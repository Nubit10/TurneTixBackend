import { RealtimeService } from '../realtime/realtime.service';
import type { RealtimeEvent } from '../realtime/interfaces/realtime-event';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, EntityTarget, In, Repository } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import { reportProfessionalOf } from '../appointments/helpers/appointment-transitions';
import { todayIn, wallClockOf } from '../appointments/helpers/local-time';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from '../appointments/interfaces/appointment-status';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { Business } from '../businesses/entities/business.entity';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { personKey } from '../common/helpers/person-key';
import { Professional } from '../professionals/entities/professional.entity';
import { UsualShiftsService } from '../professionals/usual-shifts.service';
import { HeavyQueriesService } from '../security/heavy-queries.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Ticket } from '../tickets/entities/ticket.entity';
import { PurgeDto } from './dto/purge.dto';
import { AppointmentImport } from './entities/appointment-import.entity';
import { ImportCatalog, ImportCatalogService } from './import-catalog.service';
import { ImportFormatsService } from './import-formats.service';
import { FormatUsed, ReportFormat } from './interfaces/import-format';
import {
  importDetail,
  importResult,
  ImportResult,
  ReportAndManual,
  FixedOfficeKept,
} from './helpers/import-result';
import {
  appointmentKey,
  decideRow,
  matchRows,
  patientKey,
  planMoves,
  RowKeys,
  SkipReason,
  whoOf,
} from './helpers/load-plan';
import {
  ANON_MARK,
  ANONYMOUS_NAME,
  DayCount,
  limitProblem,
  PurgeSummary,
  purgeSummary,
  retentionLimit,
} from './helpers/purge';
import { MAX_ROWS, NEW_FORMAT } from './helpers/report-file';
import { readReportApart } from './helpers/report-reader';
import { SALUD_PLUS } from './helpers/report-format';
import {
  errorsToStore,
  ReportRow,
  RowError,
  UnknownFormat,
} from './helpers/report-row';
import { Shift } from '../professionals/interfaces/shift';

/** Cuántas citas se aceptan de una vez (monolito: `MAXIMO_FILAS`). */

/** Filas por INSERT: lejos del tope de parámetros de Postgres. */
const INSERT_CHUNK = 1_000;

const NO_FILE = 'Adjunta el archivo del reporte de citas.';
const EMPTY_FILE = 'El archivo está vacío.';
const NO_APPOINTMENTS =
  'El archivo no contiene ninguna cita. Verifica que sea el Reporte de citas asignadas.';
const PAST_DAY =
  'El archivo es de un día que ya pasó. Confirma que quieres cargarlo.';
const ASK_THE_ADMIN =
  'Este archivo tiene un formato nuevo. Pide al administrador que lo configure.';
const ONLY_ADMIN =
  'Solo el administrador puede configurar un formato de carga.';
const UNRESOLVED =
  'No se pudo asignar al médico o al servicio. Vuelve a subir el archivo; si se repite, avisa a sistemas.';
const TOO_MANY_ROWS = `El archivo trae más de ${MAX_ROWS} citas, lo máximo que se carga de una vez. Súbelo por días.`;
const CONFIRMATION_MISMATCH = 'La fecha escrita no coincide con la del límite.';

/** Cuántas filas de muestra lleva la vista previa. */
const PREVIEW_ROWS = 5;

export interface ImportedFile {
  name: string;
  data: Uint8Array;
}

export interface ImportOptions {
  confirmPastDays: boolean;
  /** El formato que acaba de configurar el administrador (SPEC-49). */
  chosen?: ReportFormat;
}

export interface ImportSummary {
  importId: string;
  /** SPEC-49: con qué formato se leyó. */
  format: FormatUsed;
  dates: string[];
  rowsRead: number;
  created: number;
  updated: number;
  /** SPEC-49: cambiaron de hora o de día en el archivo. */
  moved: number;
  skipped: number;
  skippedBy: Record<SkipReason, number>;
  professionals: number;
  errors: { row: number; patient?: string; reason: string }[];
  hidden: { appointments: number; professionals: string[] };
  notIncluded: number;
  catalog: ImportCatalog['created'];
  joined: ReportAndManual[];
  similar: ReportAndManual[];
  fixedOfficeKept: FixedOfficeKept[];
  notMoved: string[];
  /** SPEC-49: médicos sin consultorio, que no podrán llamar. */
  toConfigure: { id: string; name: string }[];
  withoutRoom: string[];
  shiftsAdjusted: { professional: string; before: Shift; after: Shift }[];
  result: ImportResult;
}

/**
 * Las filas que todavía llevan datos del paciente. Una cita sin documento
 * (SPEC-49) lleva el nombre; un turno guarda su copia, venga o no de una cita.
 */
const STILL_NAMED = {
  appointments: `("patientDocument" IS NULL OR "patientDocument" NOT LIKE '${ANON_MARK}%')`,
  tickets: `("patientName" <> '${ANONYMOUS_NAME}' OR "patientFirstName" IS NOT NULL)`,
};

/** Lo que se le escribe a una cita guardada. */
interface Change {
  id: string;
  data: Partial<Appointment>;
  /** Con esto, la cita cambia de hora: cómo estaba al leerla. */
  from?: Appointment;
  /** Se ve en la agenda: cuenta en el resumen. */
  shown: boolean;
}

interface Applied {
  created: number;
  updated: number;
  moved: number;
  skippedBy: Record<SkipReason, number>;
  hidden: { keys: Set<string>; professionals: Set<string> };
  errors: RowError[];
  /** Claves (con el médico del reporte) de las citas que traía el archivo. */
  seen: Set<string>;
}

type NewAppointment = Pick<
  Appointment,
  | 'businessId'
  | 'patientDocument'
  | 'patientKey'
  | 'documentType'
  | 'patientName'
  | 'patientFirstName'
  | 'professionalId'
  | 'serviceId'
  | 'startsAt'
  | 'date'
  | 'procedure'
  | 'cups'
  | 'origin'
  | 'reportProfessionalId'
  | 'importId'
>;

const keyOfStored = (a: Appointment) =>
  appointmentKey(a.date, whoOf(a), reportProfessionalOf(a), a.startsAt);

/**
 * SPEC-49, regla 14: la misma cita vista por el nombre, cuando a uno de los
 * dos lados le falta el documento. `hasDocument` es el de la cita guardada.
 */
const nameKey = (
  hasDocument: boolean,
  a: { date: string; patientName: string; startsAt: Date },
  professionalId: string,
) =>
  `${hasDocument}|${appointmentKey(a.date, personKey(a.patientName), professionalId, a.startsAt)}`;

/**
 * Carga diaria del reporte de citas y purga de datos de pacientes (SPEC-10;
 * monolito: `lib/citas/importar-reporte.ts` y `purga.ts`).
 *
 * Subir el mismo archivo dos veces es inofensivo; un paciente que ya llegó no
 * se toca; las horas entran tal cual (sin parrilla ni cupo); las citas del día
 * que el archivo ya no trae NO se cancelan, solo se cuentan.
 *
 * SPEC-49: el archivo puede ser de otro sistema. Solo Salud Plus trae el
 * servicio y el consultorio; con los demás manda la ficha del médico.
 */
@Injectable()
export class AppointmentImportsService {
  constructor(
    @InjectRepository(AppointmentImport)
    private readonly importRepository: Repository<AppointmentImport>,
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    private readonly catalogService: ImportCatalogService,
    private readonly formats: ImportFormatsService,
    private readonly appointmentsService: AppointmentsService,
    private readonly usualShifts: UsualShiftsService,
    private readonly heavyQueries: HeavyQueriesService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
  ) {}

  private get manager(): EntityManager {
    return this.appointmentRepository.manager;
  }

  // --- Carga ---

  async import(
    user: AuthenticatedUser,
    file: ImportedFile | undefined,
    options: ImportOptions,
    ip: string | null,
  ): Promise<ImportSummary> {
    const businessId = requireBusiness(user);
    requireFile(file);
    if (options.chosen && user.role !== UserRole.ADMIN)
      throw new ForbiddenException(ONLY_ADMIN);
    const summary = await this.heavyQueries.run(
      'import',
      { userId: user.id, ip },
      () => this.load(user, businessId, file, options),
    );
    // Ya cargó con él: la próxima vez entra solo.
    if (options.chosen) await this.formats.save(user, options.chosen, ip);
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CITAS_IMPORTADAS,
      success: true,
      identifier: file.name,
      detail: importDetail(summary),
    });
    await this.announce(businessId, summary);
    return summary;
  }

  /**
   * Una `queue.changed` por fila de HOY que tocó la carga (no por cita), y
   * `settings.changed` si el catálogo cambió (SPEC-18). Nunca tumba la carga.
   */
  private announce(businessId: string, summary: ImportSummary) {
    return this.realtime.publishSafely(businessId, async () => {
      const today = todayIn(await this.timeZoneOf(businessId));
      const touched: Array<{ serviceId: string; professionalId: string }> =
        summary.dates.includes(today)
          ? await this.appointmentRepository
              .createQueryBuilder('a')
              .select('a.serviceId', 'serviceId')
              .addSelect('a.professionalId', 'professionalId')
              .distinct(true)
              .where('a.businessId = :businessId', { businessId })
              .andWhere('a.importId = :importId', {
                importId: summary.importId,
              })
              .andWhere('a.date = :today', { today })
              .getRawMany()
          : [];
      const catalogChanged =
        Object.values(summary.catalog).some((list) => list.length > 0) ||
        summary.joined.length > 0;
      return [
        ...touched.map((r): RealtimeEvent => ({
          type: 'queue.changed',
          serviceId: r.serviceId,
          professionalId: r.professionalId,
        })),
        ...(catalogChanged ? [{ type: 'settings.changed' } as const] : []),
      ];
    });
  }

  /**
   * Lo que se leería de ese archivo con ese formato (SPEC-49), para revisarlo
   * antes de guardarlo. No escribe nada.
   */
  async previewImport(
    user: AuthenticatedUser,
    file: ImportedFile | undefined,
    chosen: ReportFormat | undefined,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    requireFile(file);
    return this.heavyQueries.run(
      'import_preview',
      { userId: user.id, ip },
      async () => {
        const timeZone = await this.timeZoneOf(businessId);
        const read = await this.read(user, businessId, file, timeZone, chosen);
        // Fila 0: el problema es del archivo, no de una cita.
        if (read.rows.length === 0 && (read.errors[0]?.row ?? 0) === 0)
          throw new BadRequestException(
            read.errors[0]?.reason ?? NO_APPOINTMENTS,
          );
        return {
          format: read.format,
          valid: read.rows.length,
          rejected: read.errors.length,
          dates: read.dates,
          rows: read.rows.slice(0, PREVIEW_ROWS).map((r) => ({
            row: r.row,
            date: r.date,
            time: wallClockOf(r.startsAt, timeZone).time,
            patientName: r.patientName,
            patientDocument: r.patientDocument,
            professional: r.professional.name,
          })),
          errors: read.errors
            .slice(0, PREVIEW_ROWS)
            .map(({ row, patient, reason }) =>
              patient ? { row, patient, reason } : { row, reason },
            ),
        };
      },
    );
  }

  /** Lee el archivo con el formato que le toca; uno desconocido, 409. */
  private async read(
    user: AuthenticatedUser,
    businessId: string,
    file: ImportedFile,
    timeZone: string,
    chosen: ReportFormat | undefined,
  ) {
    const read = await readReportApart(file.data, timeZone, {
      chosen,
      saved: chosen ? [] : await this.formats.ofBusiness(businessId),
    });
    if (read.unknown) throw unknownFormat(user, read.unknown);
    return read;
  }

  private async load(
    user: AuthenticatedUser,
    businessId: string,
    file: ImportedFile,
    { confirmPastDays, chosen }: ImportOptions,
  ): Promise<ImportSummary> {
    const timeZone = await this.timeZoneOf(businessId);
    const today = todayIn(timeZone);
    const read = await this.read(user, businessId, file, timeZone, chosen);
    // Sin formato solo hay errores: no llega más allá del 400 de abajo.
    const format = read.format ?? { name: SALUD_PLUS, source: 'builtin' };

    if (read.rows.length === 0) {
      // Se registra igual: al día siguiente, el rastro de que se intentó y de
      // qué dijo el sistema es justo lo que hace falta.
      await this.importRepository.save(
        this.importRepository.create({
          businessId,
          fileName: file.name,
          formatName: read.format?.name ?? null,
          uploadedBy: user.id,
          rowsRead: 0,
          errors: read.errors.length ? errorsToStore(read.errors) : null,
        }),
      );
      throw new BadRequestException(read.errors[0]?.reason ?? NO_APPOINTMENTS);
    }
    if (read.rows.length > MAX_ROWS)
      throw new BadRequestException(TOO_MANY_ROWS);

    // Antes de tocar el catálogo: si no confirma, no queda ni un médico creado.
    const past = read.dates.filter((d) => d < today);
    if (past.length > 0 && !confirmPastDays)
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: PAST_DAY,
        requiresConfirmation: 'past-day',
        dates: past,
      });

    const ownCatalog = format.name === SALUD_PLUS;
    const catalog = await this.catalogService.ensure(
      businessId,
      read.rows,
      ownCatalog,
    );
    // Después del catálogo: la carga pudo cambiarle el consultorio al médico.
    // Un archivo de varios días se decide con el primero (lo normal es uno).
    const attending = await this.appointmentsService.attendingIds(
      businessId,
      read.dates[0],
    );
    const fileProfessionals = [...new Set(catalog.professionals.values())];
    const names = new Map(
      (
        await this.manager.find(Professional, {
          where: { businessId, id: In(fileProfessionals) },
          select: { id: true, name: true },
        })
      ).map((p) => [p.id, p.name]),
    );

    const record = await this.importRepository.save(
      this.importRepository.create({
        businessId,
        fileName: file.name,
        formatName: format.name,
        uploadedBy: user.id,
        date: read.dates.length === 1 ? read.dates[0] : null,
        rowsRead: read.rows.length,
      }),
    );

    const applied = await this.apply(businessId, read.rows, catalog, {
      importId: record.id,
      attending,
      names,
      today,
      ownCatalog,
    });

    // Después de guardar: la jornada sale de las citas que ya tiene. Solo los
    // días y los médicos del archivo, también los que no atienden.
    const shifts = await this.usualShifts.recalculate(
      businessId,
      timeZone,
      read.dates,
      fileProfessionals,
    );
    const notIncluded = await this.countNotIncluded(
      businessId,
      read.dates,
      applied.seen,
      attending,
    );

    const errors = [...read.errors, ...applied.errors];
    const skipped = Object.values(applied.skippedBy).reduce((a, b) => a + b, 0);
    await this.importRepository.update(record.id, {
      created: applied.created,
      // La que cambió de hora también es una cita corregida.
      updated: applied.updated + applied.moved,
      skipped,
      errors: errors.length ? errorsToStore(errors) : null,
    });

    const base = {
      importId: record.id,
      format,
      dates: read.dates,
      rowsRead: read.rows.length,
      created: applied.created,
      updated: applied.updated,
      moved: applied.moved,
      skipped,
      skippedBy: applied.skippedBy,
      professionals: fileProfessionals.filter((id) => attending.has(id)).length,
      errors: errors.map(({ row, patient, reason }) =>
        patient ? { row, patient, reason } : { row, reason },
      ),
      hidden: {
        appointments: applied.hidden.keys.size,
        professionals: [...applied.hidden.professionals],
      },
      notIncluded,
      catalog: catalog.created,
      joined: catalog.joined,
      similar: catalog.similar,
      fixedOfficeKept: catalog.fixedOfficeKept,
      notMoved: catalog.notMoved,
      toConfigure: catalog.toConfigure,
      withoutRoom: catalog.withoutRoom,
      shiftsAdjusted: shifts.adjustments.map((a) => ({
        professional: a.name,
        before: a.before,
        after: a.after,
      })),
    };
    return { ...base, result: importResult(base, today) };
  }

  /**
   * Se leen de una vez las citas de esos días y se comparan en memoria. Todo
   * se escribe en UNA transacción: la agenda del día entra completa o no
   * entra. `orIgnore` cubre a dos operadores subiendo el archivo a la vez.
   */
  private async apply(
    businessId: string,
    rows: ReportRow[],
    catalog: ImportCatalog,
    context: {
      importId: string;
      attending: Set<string>;
      names: Map<string, string>;
      today: string;
      ownCatalog: boolean;
    },
  ): Promise<Applied> {
    const dates = [...new Set(rows.map((r) => r.date))];
    const existing = await this.appointmentRepository.find({
      where: { businessId, date: In(dates) },
    });
    // Por el médico DEL REPORTE: la pasada a otro se sigue reconociendo.
    const byProfessional = new Map(existing.map((a) => [keyOfStored(a), a]));
    const reassignedByPatient = new Map(
      existing
        .filter((a) => a.reassignedAt !== null)
        .map((a) => [patientKey(a.date, whoOf(a), a.startsAt), a]),
    );
    const byName = new Map(
      existing.map((a) => [
        nameKey(a.patientDocument !== null, a, reportProfessionalOf(a)),
        a,
      ]),
    );
    const matched = matchRows(
      { byProfessional, reassignedByPatient, byName },
      rows.map((row) => keysOf(row, catalog)),
    );
    const moves = context.ownCatalog
      ? new Map<ReportRow, Appointment>()
      : movesOf(rows, matched, existing, catalog, context.today);

    const applied: Applied = {
      created: 0,
      updated: 0,
      moved: 0,
      skippedBy: { repeatedInFile: 0, unchanged: 0, patientArrived: 0 },
      hidden: { keys: new Set(), professionals: new Set() },
      errors: [],
      seen: new Set(),
    };
    const visible: NewAppointment[] = [];
    const hidden: NewAppointment[] = [];
    const changes: Change[] = [];

    const given = (value: string | null) =>
      value === null && !context.ownCatalog ? undefined : value;
    rows.forEach((row, index) => {
      const professionalId = catalog.professionals.get(row.professional.key);
      const moving = moves.get(row);
      const stored = matched[index] ?? moving;
      const serviceId = row.service
        ? catalog.services.get(row.service.key)
        : // El de la ficha; si la cita la pasaron a otro médico, el que tiene.
          stored && stored.professionalId !== professionalId
          ? stored.serviceId
          : professionalId && catalog.serviceOfProfessional.get(professionalId);
      if (!professionalId || !serviceId) {
        applied.errors.push({
          row: row.row,
          patient: row.patientName,
          reason: UNRESOLVED,
        });
        return;
      }
      const key = appointmentKey(
        row.date,
        whoOf(row),
        professionalId,
        row.startsAt,
      );
      const seen = applied.seen.has(key);
      applied.seen.add(key);
      // Vino en el archivo aunque fuera con otro médico: no es "no incluida".
      if (stored) applied.seen.add(keyOfStored(stored));

      const decision = decideRow({
        row: {
          patientName: row.patientName,
          serviceId,
          patientDocument: row.patientDocument,
          patientFirstName: row.patientFirstName,
          // Salud Plus trae siempre las tres: vacía es que ya no tiene.
          documentType: given(row.documentType),
          procedure: given(row.procedure),
          cups: given(row.cups),
        },
        stored: stored && {
          ...stored,
          reassigned: stored.reassignedAt !== null,
        },
        seen,
      });

      // La pasada a otro médico se juzga por con quién está ahora.
      const shown = context.attending.has(
        stored?.professionalId ?? professionalId,
      );
      if (!shown) {
        applied.hidden.keys.add(key);
        applied.hidden.professionals.add(
          context.names.get(professionalId) ?? row.professional.name,
        );
      }

      if (moving) {
        changes.push({
          id: moving.id,
          from: moving,
          shown,
          data: {
            ...(decision.action === 'update' ? forStore(decision.data) : {}),
            startsAt: row.startsAt,
            date: row.date,
            importId: context.importId,
          },
        });
        return;
      }
      if (decision.action === 'skip') {
        if (shown) applied.skippedBy[decision.reason] += 1;
        return;
      }
      if (decision.action === 'create') {
        (shown ? visible : hidden).push({
          businessId,
          patientDocument: row.patientDocument,
          patientKey: row.patientDocument ? null : personKey(row.patientName),
          documentType: row.documentType,
          patientName: row.patientName,
          patientFirstName: row.patientFirstName,
          professionalId,
          serviceId,
          startsAt: row.startsAt,
          date: row.date,
          procedure: row.procedure,
          cups: row.cups,
          origin: AppointmentOrigin.IMPORT,
          reportProfessionalId: professionalId,
          importId: context.importId,
        });
        return;
      }
      changes.push({
        id: decision.id,
        shown,
        data: { ...forStore(decision.data), importId: context.importId },
      });
    });

    if (visible.length + hidden.length + changes.length === 0) return applied;

    await this.manager.transaction(async (tx) => {
      applied.created = await insertIgnoring(tx, visible);
      await insertIgnoring(tx, hidden);
      for (const change of changes) {
        const skipped = await applyChange(tx, businessId, change);
        if (!change.shown) continue;
        if (skipped) applied.skippedBy[skipped] += 1;
        else if (change.from) applied.moved += 1;
        else applied.updated += 1;
      }
    });
    // Las que el índice único rechazó ya estaban: otra carga las guardó a la vez.
    applied.skippedBy.unchanged += visible.length - applied.created;
    return applied;
  }

  /** Programadas de esos días que el archivo no trae, sin las de quien no atiende. */
  private async countNotIncluded(
    businessId: string,
    dates: string[],
    seen: Set<string>,
    attending: Set<string>,
  ): Promise<number> {
    const scheduled = await this.appointmentRepository.find({
      where: {
        businessId,
        date: In(dates),
        status: AppointmentStatus.SCHEDULED,
      },
      select: {
        id: true,
        date: true,
        patientDocument: true,
        patientName: true,
        professionalId: true,
        reportProfessionalId: true,
        startsAt: true,
      },
    });
    return scheduled.filter(
      (a) => attending.has(a.professionalId) && !seen.has(keyOfStored(a)),
    ).length;
  }

  // --- Purga ---

  /** Cuánto se anonimizaría. No escribe. */
  async previewPurge(
    user: AuthenticatedUser,
    before: string | undefined,
    ip: string | null,
  ): Promise<PurgeSummary> {
    const businessId = requireBusiness(user);
    const today = todayIn(await this.timeZoneOf(businessId));
    const limit = before ?? retentionLimit(today);
    rejectIf(limitProblem(limit, today));
    return this.heavyQueries.run('purge_preview', { userId: user.id, ip }, () =>
      this.countToPurge(this.manager, businessId, limit),
    );
  }

  /**
   * Anonimiza las citas y los turnos anteriores a `before`; conserva las filas.
   * Todo o nada: con la mitad hecha se creería que ya no quedan nombres.
   */
  async purge(
    user: AuthenticatedUser,
    dto: PurgeDto,
    ip: string | null,
  ): Promise<PurgeSummary> {
    const businessId = requireBusiness(user);
    if (dto.confirmation.trim() !== dto.before)
      throw new BadRequestException(CONFIRMATION_MISMATCH);
    const today = todayIn(await this.timeZoneOf(businessId));
    rejectIf(limitProblem(dto.before, today));
    const summary = await this.heavyQueries.run(
      'purge',
      { userId: user.id, ip },
      () =>
        this.manager.transaction(async (tx) => {
          const { days } = await this.countToPurge(tx, businessId, dto.before);
          const old = { businessId, before: dto.before };
          const appointments = await tx
            .createQueryBuilder()
            .update(Appointment)
            .set({
              patientName: ANONYMOUS_NAME,
              // El id evita chocar con el índice único del día.
              patientDocument: () => `'${ANON_MARK}' || "id"::text`,
              patientFirstName: null,
              patientKey: null,
              documentType: null,
              procedure: null,
              cups: null,
            })
            .where('"businessId" = :businessId AND "date" < :before', old)
            .andWhere(STILL_NAMED.appointments)
            .execute();
          const tickets = await tx
            .createQueryBuilder()
            .update(Ticket)
            .set({ patientName: ANONYMOUS_NAME, patientFirstName: null })
            .where('"businessId" = :businessId AND "date" < :before', old)
            .andWhere(STILL_NAMED.tickets)
            .execute();
          return {
            before: dto.before,
            days,
            appointments: appointments.affected ?? 0,
            tickets: tickets.affected ?? 0,
          };
        }),
    );
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CITAS_DATOS_PURGADOS,
      success: true,
      identifier: summary.before,
      detail: { ...summary },
    });
    return summary;
  }

  /** Lo ya anonimizado no cuenta: repetir la purga da 0. */
  private async countToPurge(
    manager: EntityManager,
    businessId: string,
    before: string,
  ): Promise<PurgeSummary> {
    const perDay = (
      entity: EntityTarget<Appointment | Ticket>,
      stillNamed: string,
    ) =>
      manager
        .createQueryBuilder(entity, 'x')
        .select('x.date', 'date')
        .addSelect('COUNT(*)::int', 'count')
        .where('x.businessId = :businessId', { businessId })
        .andWhere('x.date < :before', { before })
        .andWhere(stillNamed)
        .groupBy('x.date')
        .getRawMany<DayCount>();
    return purgeSummary(
      before,
      await perDay(Appointment, STILL_NAMED.appointments),
      await perDay(Ticket, STILL_NAMED.tickets),
    );
  }

  private async timeZoneOf(businessId: string): Promise<string> {
    const business = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    return business.timeZone;
  }
}

/** Las claves con que la fila busca su cita; `null` si su médico no se resolvió. */
function keysOf(row: ReportRow, catalog: ImportCatalog): RowKeys {
  const professionalId = catalog.professionals.get(row.professional.key);
  if (!professionalId) return null;
  const who = whoOf(row);
  return {
    ofAppointment: appointmentKey(row.date, who, professionalId, row.startsAt),
    ofPatient: patientKey(row.date, who, row.startsAt),
    // La guardada a la que le falta (o le sobra) el documento.
    ofName: nameKey(row.patientDocument === null, row, professionalId),
  };
}

/**
 * SPEC-49, regla 17: las filas nuevas que en realidad son una cita guardada a
 * otra hora u otro día. Solo de hoy en adelante, y solo citas que nadie tocó a
 * mano: programadas, de una carga, sin reprogramar ni reasignar.
 */
function movesOf(
  rows: readonly ReportRow[],
  matched: readonly (Appointment | undefined)[],
  existing: readonly Appointment[],
  catalog: ImportCatalog,
  today: string,
): Map<ReportRow, Appointment> {
  const claimed = new Set(matched);
  const person = (professionalId: string, who: string) =>
    `${professionalId}|${who}`;
  const left = existing
    .filter(
      (a) =>
        !claimed.has(a) &&
        a.status === AppointmentStatus.SCHEDULED &&
        a.origin === AppointmentOrigin.IMPORT &&
        a.rescheduleCount === 0 &&
        a.reassignedAt === null &&
        a.date >= today,
    )
    .map((a) => ({
      value: a,
      person: person(reportProfessionalOf(a), whoOf(a)),
    }));
  // La misma fila repetida en el archivo cuenta una vez.
  const fresh = new Map<string, { value: ReportRow; person: string }>();
  rows.forEach((row, i) => {
    const professionalId = catalog.professionals.get(row.professional.key);
    if (matched[i] || !professionalId || row.date < today) return;
    const of = person(professionalId, whoOf(row));
    const key = `${of}|${row.startsAt.toISOString()}`;
    if (!fresh.has(key)) fresh.set(key, { value: row, person: of });
  });
  return planMoves(left, [...fresh.values()]);
}

/**
 * Escribe un cambio; si no se pudo, dice por qué. Una cita solo se mueve si
 * sigue como se leyó: su paciente pudo llegar, o alguien reprogramarla,
 * mientras se cargaba el archivo. Y un hueco ya ocupado (el índice único) deja
 * esa fila sin aplicar, no tumba la carga entera.
 */
async function applyChange(
  tx: EntityManager,
  businessId: string,
  { id, data, from }: Change,
): Promise<SkipReason | null> {
  if (!from && !data.patientDocument) {
    await tx.update(Appointment, { id, businessId }, data);
    return null;
  }
  const asRead = from && {
    status: AppointmentStatus.SCHEDULED,
    startsAt: from.startsAt,
    professionalId: from.professionalId,
  };
  try {
    // Dentro de otra transacción es un punto de guardado.
    const { affected } = await tx.transaction((point) =>
      point.update(Appointment, { id, businessId, ...asRead }, data),
    );
    return affected ? null : 'patientArrived';
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return 'unchanged';
  }
}

/** Al completar el documento, el nombre deja de ser la clave (SPEC-49). */
const forStore = (data: Partial<Appointment>): Partial<Appointment> =>
  data.patientDocument ? { ...data, patientKey: null } : data;

function requireFile(
  file: ImportedFile | undefined,
): asserts file is ImportedFile {
  if (!file) throw new BadRequestException(NO_FILE);
  if (file.data.length === 0) throw new BadRequestException(EMPTY_FILE);
}

/** La pregunta de la regla 2: las columnas solo se le dan a quien las puede configurar. */
function unknownFormat(user: AuthenticatedUser, unknown: UnknownFormat) {
  const isAdmin = user.role === UserRole.ADMIN;
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: isAdmin ? NEW_FORMAT : ASK_THE_ADMIN,
    requiresConfirmation: 'unknown-format',
    ...(isAdmin ? unknown : {}),
  });
}

/** Devuelve cuántas entraron: las repetidas las rechaza el índice único del día. */
async function insertIgnoring(
  tx: EntityManager,
  values: NewAppointment[],
): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < values.length; i += INSERT_CHUNK) {
    const result = await tx
      .createQueryBuilder()
      .insert()
      .into(Appointment)
      .values(values.slice(i, i + INSERT_CHUNK))
      .orIgnore()
      .returning('id')
      .updateEntity(false)
      .execute();
    inserted += (result.raw as unknown[]).length;
  }
  return inserted;
}

function rejectIf(problem: string | null) {
  if (problem) throw new BadRequestException(problem);
}
