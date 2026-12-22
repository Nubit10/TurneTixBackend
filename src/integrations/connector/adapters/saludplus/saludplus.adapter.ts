/**
 * EL ADAPTADOR DE SALUD PLUS (SPEC-40). El administrador solo da el
 * ambiente, el clientId, su secreto y la institución; esto sabe el resto:
 *
 *   token (client_credentials, sin refresh) → citas-rango (páginas de 500)
 *   → detalle de las citas NUEVAS (el paciente no viene en la lista, D1)
 *   → médico enlazado por su idUsuario o por nombre (D2) → forma de DigiTurno
 */
import { EntityManager, In } from 'typeorm';
import { Appointment } from '../../../../appointments/entities/appointment.entity';
import { Professional } from '../../../../professionals/entities/professional.entity';
import { IntegrationConnector } from '../../entities/integration-connector.entity';
import { callJson, ConnectorFailure } from '../../helpers/connector-http';
import type {
  MappedAppointment,
  MappingError,
} from '../../helpers/connector-mapping';
import type {
  AdapterRun,
  AgendaAdapter,
  DayRead,
  UnlinkedProfessional,
} from '../agenda-adapter';
import { MAX_ITEMS_PER_DAY } from '../generic.adapter';
import {
  DETAIL_PATH,
  externalIdOf,
  PAGE_SIZE,
  patientOf,
  professionalByName,
  RANGE_PATH,
  readEnvelope,
  SALUDPLUS_URLS,
  type SaludPlusCita,
  type SaludPlusPatient,
  type SaludPlusSettings,
  statusOf,
  toAppointment,
  TOKEN_PATH,
  wallClockOfCita,
} from './saludplus-api';

const MAX_PAGES = 50;
/** Regla 3: como mucho 4 detalles a la vez y 300 por día leído. */
const DETAIL_CONCURRENCY = 4;
const DETAIL_BUDGET = 300;
const PREVIEW_DETAILS = 5;
/** El token se renueva 5 minutos antes de vencer. */
const TOKEN_MARGIN_S = 300;
/** Una cita que Salud Plus dio sin paciente se vuelve a preguntar cada 30 min. */
const RETRY_MISSING_MS = 30 * 60_000;
const MAX_CACHED = 50_000;

/**
 * Lo que ya se preguntó a Salud Plus ese día, por conector: así una cita que
 * el núcleo rechaza (y por eso no queda guardada) no cuesta un detalle por
 * ciclo (regla 3).
 */
interface PatientMemory {
  date: string;
  patients: Map<string, SaludPlusPatient>;
  missingUntil: Map<string, number>;
}

export const BAD_CREDENTIALS = 'Salud Plus no aceptó el clientId o el secreto.';
export const NO_PERMISSION =
  'El usuario de integración de Salud Plus no tiene permiso para leer citas.';

export class SaludPlusAdapter implements AgendaAdapter {
  readonly kind = 'saludplus' as const;
  private readonly tokens = new Map<string, { token: string; until: number }>();
  private readonly memory = new Map<string, PatientMemory>();

  constructor(
    private readonly manager: EntityManager,
    private readonly dev: () => boolean,
    private readonly devUrl: () => string | null,
  ) {}

  forget(connectorId: string) {
    this.tokens.delete(connectorId);
    this.memory.delete(connectorId);
  }

  private memoryOf(connectorId: string, date: string): PatientMemory {
    let m = this.memory.get(connectorId);
    if (!m || m.date !== date || m.patients.size > MAX_CACHED) {
      m = { date, patients: new Map(), missingUntil: new Map() };
      // "Probar" con una configuración sin guardar no deja memoria.
      if (!connectorId.startsWith('prueba:')) this.memory.set(connectorId, m);
    }
    return m;
  }

  /** La URL de su API para ese ambiente (regla 1). */
  baseUrl(settings: SaludPlusSettings): string {
    if (settings.environment === 'local') {
      const url = this.dev() ? this.devUrl() : null;
      if (!url)
        throw new ConnectorFailure(
          'El ambiente "local" de Salud Plus solo existe en desarrollo (SALUDPLUS_DEV_URL).',
        );
      return url.replace(/\/+$/, '');
    }
    return SALUDPLUS_URLS[settings.environment];
  }

  async readDay(
    run: AdapterRun,
    date: string,
    timeZone: string,
  ): Promise<DayRead> {
    const { connector } = run;
    const settings = connector.saludplus as SaludPlusSettings;
    const base = this.baseUrl(settings);

    // 1. La lista del día, todas las páginas ("Probar": solo la primera).
    const citas: SaludPlusCita[] = [];
    for (let page = 1; page <= (run.preview ? 1 : MAX_PAGES); page += 1) {
      const query = new URLSearchParams({
        fechaInicial: date,
        fechaFinal: date,
        incluirCanceladas: 'true',
        PageSize: String(PAGE_SIZE),
        PageNumber: String(page),
      });
      const env = readEnvelope(
        await this.get(run, base, `${RANGE_PATH}?${query}`),
        'leer las citas',
      );
      const list = env.result ?? [];
      if (!Array.isArray(list))
        throw new ConnectorFailure(
          'Salud Plus no devolvió una lista de citas.',
        );
      citas.push(...(list as SaludPlusCita[]));
      if (citas.length > MAX_ITEMS_PER_DAY)
        throw new ConnectorFailure(
          `Trajo más de ${MAX_ITEMS_PER_DAY} citas en un día.`,
        );
      if (!env.meta?.hasNextPage || list.length === 0) break;
    }

    // 2. Lo que DigiTurno ya sabe: pacientes de citas guardadas y médicos.
    const ids = citas
      .filter((c) => c && c.idCita !== undefined && c.idCita !== null)
      .map((c) => externalIdOf(c.idCita));
    const known = new Map<string, SaludPlusPatient>();
    if (ids.length)
      for (const a of await this.manager.find(Appointment, {
        where: { businessId: connector.businessId, externalId: In(ids) },
        select: {
          id: true,
          externalId: true,
          patientDocument: true,
          patientName: true,
        },
      }))
        if (a.externalId && a.patientDocument && a.patientName)
          known.set(a.externalId, {
            document: a.patientDocument,
            name: a.patientName,
          });
    const links: Record<string, string> = {
      ...(connector.professionalLinks ?? {}),
    };
    const newLinks: Record<string, string> = {};
    let professionals: Professional[] | null = null;

    // 3. Cada cita: día, estado, médico. Lo que necesita detalle, a la cola.
    const keep = new Set<string>();
    const errors: MappingError[] = [];
    const unlinked = new Map<string, UnlinkedProfessional>();
    const ready: Array<{
      cita: SaludPlusCita;
      when: { date: string; time: string };
      professionalId: string;
      status: 'SCHEDULED' | 'CANCELLED';
    }> = [];
    let ignored = 0;
    let otherDay = 0;
    for (const [index, cita] of citas.entries()) {
      if (!cita || cita.idCita === undefined || cita.idCita === null) {
        errors.push({
          index,
          externalId: null,
          field: 'idCita',
          message: 'La cita no trae idCita.',
        });
        continue;
      }
      const externalId = externalIdOf(cita.idCita);
      const when = wallClockOfCita(cita.fechaHoraInicio, timeZone);
      if (!when) {
        errors.push({
          index,
          externalId,
          field: 'fechaHoraInicio',
          message: `No entiendo la fecha "${String(cita.fechaHoraInicio).slice(0, 40)}".`,
        });
        keep.add(externalId);
        continue;
      }
      if (when.date !== date) {
        otherDay += 1;
        continue;
      }
      const status = statusOf(cita.estado);
      if (status === 'IGNORE') {
        ignored += 1;
        keep.add(externalId);
        continue;
      }
      // Una cancelada que DigiTurno nunca tuvo no hace falta crearla.
      if (status === 'CANCELLED' && !known.has(externalId)) {
        ignored += 1;
        continue;
      }
      const userId = String(cita.idUsuario ?? '');
      let professionalId: string | null =
        links[userId] ?? newLinks[userId] ?? null;
      if (professionalId) {
        professionals ??= await this.professionalsOf(connector.businessId);
        // Un enlace a un médico borrado o apagado no sirve: vuelve a buscar.
        const linked = professionalId;
        if (!professionals.some((p) => p.id === linked && p.isActive))
          professionalId = null;
      }
      if (!professionalId && userId) {
        professionals ??= await this.professionalsOf(connector.businessId);
        professionalId = professionalByName(cita.profesional, professionals);
        if (professionalId) newLinks[userId] = professionalId;
      }
      if (!professionalId) {
        const entry = unlinked.get(userId) ?? {
          externalUserId: userId,
          name: (cita.profesional ?? '').trim(),
          appointments: 0,
        };
        entry.appointments += 1;
        unlinked.set(userId, entry);
        keep.add(externalId);
        continue;
      }
      ready.push({ cita, when, professionalId, status });
    }

    // 4. El paciente: lo conocido se reusa; lo nuevo se pide (con topes).
    const memory = this.memoryOf(connector.id, date);
    const now = Date.now();
    for (const [id, patient] of memory.patients)
      if (!known.has(id)) known.set(id, patient);
    const missing = ready.filter((r) => {
      const id = externalIdOf(r.cita.idCita);
      if (known.has(id)) return false;
      if ((memory.missingUntil.get(id) ?? 0) > now) {
        errors.push(missingPatientError(id));
        return false;
      }
      return true;
    });
    const budget = run.preview ? PREVIEW_DETAILS : DETAIL_BUDGET;
    const asked = missing.slice(0, budget);
    let pendingPatient = missing.length - asked.length;
    const fetched = await this.details(run, base, asked, errors);
    for (const [id, patient] of fetched.patients)
      memory.patients.set(id, patient);
    for (const id of fetched.withoutPatient)
      memory.missingUntil.set(id, now + RETRY_MISSING_MS);
    const items: MappedAppointment[] = [];
    for (const r of ready) {
      const externalId = externalIdOf(r.cita.idCita);
      const patient = known.get(externalId) ?? fetched.patients.get(externalId);
      if (!patient) {
        keep.add(externalId);
        continue;
      }
      items.push(
        toAppointment(r.cita, r.when, patient, r.professionalId, r.status),
      );
    }
    pendingPatient += fetched.failed;

    // 5. Los enlaces nuevos se guardan (sin pisar los que se hicieron a mano).
    if (!run.preview && Object.keys(newLinks).length)
      await this.manager
        .createQueryBuilder()
        .update(IntegrationConnector)
        .set({
          professionalLinks: () => `"professionalLinks" || :links::jsonb`,
        })
        .setParameter('links', JSON.stringify(newLinks))
        .where('id = :id', { id: connector.id })
        .execute();

    return {
      date,
      received: citas.length,
      items,
      keep: [...keep],
      ignored,
      otherDay,
      errors,
      unlinked: [...unlinked.values()],
      pendingPatient,
    };
  }

  /** El detalle de cada cita nueva: documento y nombre del paciente. */
  private async details(
    run: AdapterRun,
    base: string,
    asked: Array<{ cita: SaludPlusCita }>,
    errors: MappingError[],
  ) {
    const patients = new Map<string, SaludPlusPatient>();
    const withoutPatient: string[] = [];
    let failed = 0;
    let next = 0;
    let fatal: ConnectorFailure | null = null;
    const worker = async () => {
      while (next < asked.length && !fatal) {
        const { cita } = asked[next];
        next += 1;
        const externalId = externalIdOf(cita.idCita);
        try {
          const env = readEnvelope(
            await this.get(
              run,
              base,
              `${DETAIL_PATH}?idCita=${encodeURIComponent(String(cita.idCita))}`,
            ),
            'leer el detalle de una cita',
          );
          const patient = patientOf(env.result);
          if (patient) patients.set(externalId, patient);
          else {
            withoutPatient.push(externalId);
            errors.push(missingPatientError(externalId));
          }
        } catch (error) {
          // Sin credenciales no sigue: se corta toda la lectura (regla 5).
          if (
            error instanceof ConnectorFailure &&
            (error.message === BAD_CREDENTIALS ||
              error.message === NO_PERMISSION)
          )
            fatal = error;
          failed += 1;
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(DETAIL_CONCURRENCY, asked.length) }, () =>
        worker(),
      ),
    );
    const stop = fatal as ConnectorFailure | null;
    if (stop) throw stop;
    return { patients, withoutPatient, failed };
  }

  private professionalsOf(businessId: string) {
    return this.manager.find(Professional, {
      where: { businessId },
      select: { id: true, name: true, isActive: true },
    });
  }

  /** GET con el token; un 401 pide token nuevo y repite UNA vez (regla del token). */
  private async get(
    run: AdapterRun,
    base: string,
    path: string,
  ): Promise<unknown> {
    const call = async () =>
      callJson(
        {
          method: 'GET',
          url: `${base}${path}`,
          headers: { Authorization: `Bearer ${await this.tokenOf(run, base)}` },
        },
        this.dev(),
      );
    try {
      return (await call()).json;
    } catch (error) {
      if (error instanceof ConnectorFailure && error.status === 401) {
        this.tokens.delete(run.connector.id);
        try {
          return (await call()).json;
        } catch (again) {
          throw this.explain(again);
        }
      }
      throw this.explain(error);
    }
  }

  /** El token de servidor a servidor: sin refresh, se pide otro al vencer. */
  private async tokenOf(run: AdapterRun, base: string): Promise<string> {
    const { id } = run.connector;
    const cached = this.tokens.get(id);
    if (cached && cached.until > Date.now()) return cached.token;
    const settings = run.connector.saludplus as SaludPlusSettings;
    let json: unknown;
    try {
      json = (
        await callJson(
          {
            method: 'POST',
            url: `${base}${TOKEN_PATH}`,
            headers: {},
            body: JSON.stringify({
              clientId: settings.clientId,
              clientSecret: run.secrets.clientSecret ?? '',
              idInstitucion: settings.idInstitucion,
            }),
          },
          this.dev(),
        )
      ).json;
    } catch (error) {
      if (error instanceof ConnectorFailure && error.status === 401)
        throw new ConnectorFailure(BAD_CREDENTIALS, 401);
      throw this.explain(error);
    }
    const env = readEnvelope(json, 'dar el token');
    const result = env.result as { token?: unknown; expiresIn?: unknown };
    if (typeof result?.token !== 'string' || !result.token)
      throw new ConnectorFailure('Salud Plus no devolvió el token.');
    const expires = Number(result.expiresIn);
    const ttl =
      Number.isFinite(expires) && expires > TOKEN_MARGIN_S + 60
        ? expires - TOKEN_MARGIN_S
        : 60;
    if (!id.startsWith('prueba:'))
      this.tokens.set(id, {
        token: result.token,
        until: Date.now() + ttl * 1000,
      });
    return result.token;
  }

  /** Los fallos de su API, en palabras del administrador. */
  private explain(error: unknown): Error {
    if (!(error instanceof ConnectorFailure))
      return error instanceof Error ? error : new Error(String(error));
    if (error.message === BAD_CREDENTIALS) return error;
    if (error.status === 401) return new ConnectorFailure(BAD_CREDENTIALS, 401);
    if (error.status === 403) return new ConnectorFailure(NO_PERMISSION, 403);
    if (error.status === null || error.status >= 500)
      return new ConnectorFailure(
        `Salud Plus no responde: ${error.message}`,
        error.status,
      );
    return error;
  }
}

function missingPatientError(externalId: string): MappingError {
  return {
    index: -1,
    externalId,
    field: 'paciente',
    message:
      'Salud Plus no trae el documento o el nombre del paciente de esta cita.',
  };
}
