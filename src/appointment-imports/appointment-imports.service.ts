import { RealtimeService } from '../realtime/realtime.service';
import type { RealtimeEvent } from '../realtime/interfaces/realtime-event';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import { reportProfessionalOf } from '../appointments/helpers/appointment-transitions';
import { todayIn } from '../appointments/helpers/local-time';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from '../appointments/interfaces/appointment-status';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { Professional } from '../professionals/entities/professional.entity';
import { UsualShiftsService } from '../professionals/usual-shifts.service';
import { HeavyQueriesService } from '../security/heavy-queries.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { PurgeDto } from './dto/purge.dto';
import { AppointmentImport } from './entities/appointment-import.entity';
import { ImportCatalog, ImportCatalogService } from './import-catalog.service';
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
  RowKeys,
  SkipReason,
} from './helpers/load-plan';
import {
  ANON_MARK,
  ANONYMOUS_NAME,
  limitProblem,
  retentionLimit,
} from './helpers/purge';
import { readReportFile } from './helpers/report-file';
import { errorsToStore, ReportRow, RowError } from './helpers/report-row';
import { Shift } from '../professionals/interfaces/shift';

/** Cuántas citas se aceptan de una vez (monolito: `MAXIMO_FILAS`). */
export const MAX_ROWS = 20_000;
/** Filas por INSERT: lejos del tope de parámetros de Postgres. */
const INSERT_CHUNK = 1_000;

const NO_FILE = 'Adjunta el archivo del reporte de citas.';
const EMPTY_FILE = 'El archivo está vacío.';
const NO_APPOINTMENTS =
  'El archivo no contiene ninguna cita. Verifica que sea el Reporte de citas asignadas.';
const PAST_DAY =
  'El archivo es de un día que ya pasó. Confirma que quieres cargarlo.';
const UNRESOLVED =
  'No se pudo asignar al médico o al servicio. Vuelve a subir el archivo; si se repite, avisa a sistemas.';
const tooManyRows = (n: number) =>
  `El archivo trae ${n} citas, más de las ${MAX_ROWS} que se cargan de una vez. Súbelo por días.`;
const CONFIRMATION_MISMATCH = 'La fecha escrita no coincide con la del límite.';

export interface ImportedFile {
  name: string;
  data: Uint8Array;
}

export interface ImportSummary {
  importId: string;
  dates: string[];
  rowsRead: number;
  created: number;
  updated: number;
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
  shiftsAdjusted: { professional: string; before: Shift; after: Shift }[];
  result: ImportResult;
}

export interface PurgeSummary {
  before: string;
  days: number;
  appointments: number;
  /** Los turnos se suman a la purga con el módulo 6. */
  tickets: number;
}

interface Applied {
  created: number;
  updated: number;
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
  | 'documentType'
  | 'patientName'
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
  appointmentKey(
    a.date,
    a.patientDocument,
    reportProfessionalOf(a),
    a.startsAt,
  );

/**
 * Carga diaria del reporte de citas y purga de datos de pacientes (SPEC-10;
 * monolito: `lib/citas/importar-reporte.ts` y `purga.ts`).
 *
 * Subir el mismo archivo dos veces es inofensivo; un paciente que ya llegó no
 * se toca; las horas entran tal cual (sin parrilla ni cupo); las citas del día
 * que el archivo ya no trae NO se cancelan, solo se cuentan.
 */
@Injectable()
export class AppointmentImportsService {
  constructor(
    @InjectRepository(AppointmentImport)
    private readonly importRepository: Repository<AppointmentImport>,
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    private readonly catalogService: ImportCatalogService,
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
    confirmPastDays: boolean,
    ip: string | null,
  ): Promise<ImportSummary> {
    const businessId = requireBusiness(user);
    if (!file) throw new BadRequestException(NO_FILE);
    if (file.data.length === 0) throw new BadRequestException(EMPTY_FILE);
    const summary = await this.heavyQueries.run(
      'import',
      { userId: user.id, ip },
      () => this.load(user, businessId, file, confirmPastDays),
    );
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

  private async load(
    user: AuthenticatedUser,
    businessId: string,
    file: ImportedFile,
    confirmPastDays: boolean,
  ): Promise<ImportSummary> {
    const timeZone = await this.timeZoneOf(businessId);
    const today = todayIn(timeZone);
    const read = await readReportFile(file.data, timeZone);

    if (read.rows.length === 0) {
      // Se registra igual: al día siguiente, el rastro de que se intentó y de
      // qué dijo el sistema es justo lo que hace falta.
      await this.importRepository.save(
        this.importRepository.create({
          businessId,
          fileName: file.name,
          uploadedBy: user.id,
          rowsRead: 0,
          errors: read.errors.length ? errorsToStore(read.errors) : null,
        }),
      );
      throw new BadRequestException(read.errors[0]?.reason ?? NO_APPOINTMENTS);
    }
    if (read.rows.length > MAX_ROWS)
      throw new BadRequestException(tooManyRows(read.rows.length));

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

    const catalog = await this.catalogService.ensure(businessId, read.rows);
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
        uploadedBy: user.id,
        date: read.dates.length === 1 ? read.dates[0] : null,
        rowsRead: read.rows.length,
      }),
    );

    const applied = await this.apply(businessId, read.rows, catalog, {
      importId: record.id,
      attending,
      names,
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
      updated: applied.updated,
      skipped,
      errors: errors.length ? errorsToStore(errors) : null,
    });

    const base = {
      importId: record.id,
      dates: read.dates,
      rowsRead: read.rows.length,
      created: applied.created,
      updated: applied.updated,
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
        .map((a) => [patientKey(a.date, a.patientDocument, a.startsAt), a]),
    );
    const matched = matchRows(
      { byProfessional, reassignedByPatient },
      rows.map((row) => keysOf(row, catalog)),
    );

    const applied: Applied = {
      created: 0,
      updated: 0,
      skippedBy: { repeatedInFile: 0, unchanged: 0, patientArrived: 0 },
      hidden: { keys: new Set(), professionals: new Set() },
      errors: [],
      seen: new Set(),
    };
    const visible: NewAppointment[] = [];
    const hidden: NewAppointment[] = [];
    const changes: { id: string; data: Partial<Appointment> }[] = [];

    rows.forEach((row, index) => {
      const professionalId = catalog.professionals.get(row.professional.key);
      const serviceId = catalog.services.get(row.service.key);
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
        row.patientDocument,
        professionalId,
        row.startsAt,
      );
      const seen = applied.seen.has(key);
      applied.seen.add(key);
      const stored = matched[index];
      // Vino en el archivo aunque fuera con otro médico: no es "no incluida".
      if (stored) applied.seen.add(keyOfStored(stored));

      const decision = decideRow({
        row: {
          patientName: row.patientName,
          documentType: row.documentType,
          procedure: row.procedure,
          cups: row.cups,
          serviceId,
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

      if (decision.action === 'skip') {
        if (shown) applied.skippedBy[decision.reason] += 1;
        return;
      }
      if (decision.action === 'create') {
        (shown ? visible : hidden).push({
          businessId,
          patientDocument: row.patientDocument,
          documentType: row.documentType,
          patientName: row.patientName,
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
        data: { ...decision.data, importId: context.importId },
      });
      if (shown) applied.updated += 1;
    });

    if (visible.length + hidden.length + changes.length === 0) return applied;

    await this.manager.transaction(async (tx) => {
      applied.created = await insertIgnoring(tx, visible);
      await insertIgnoring(tx, hidden);
      for (const change of changes)
        await tx.update(
          Appointment,
          { id: change.id, businessId },
          change.data,
        );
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

  /** Anonimiza nombre y documento de lo anterior a `before`; conserva la fila. */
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
          const preview = await this.countToPurge(tx, businessId, dto.before);
          const result = await tx
            .createQueryBuilder()
            .update(Appointment)
            .set({
              patientName: ANONYMOUS_NAME,
              // El id evita chocar con el índice único del día.
              patientDocument: () => `'${ANON_MARK}' || "id"::text`,
              documentType: null,
              procedure: null,
              cups: null,
            })
            .where('"businessId" = :businessId', { businessId })
            .andWhere('"date" < :before', { before: dto.before })
            .andWhere('"patientDocument" NOT LIKE :mark', {
              mark: `${ANON_MARK}%`,
            })
            .execute();
          return {
            before: dto.before,
            days: preview.days,
            appointments: result.affected ?? 0,
            tickets: 0,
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

  /** Las ya anonimizadas no cuentan: repetir la purga da 0. */
  private async countToPurge(
    manager: EntityManager,
    businessId: string,
    before: string,
  ): Promise<PurgeSummary> {
    const perDay = await manager
      .createQueryBuilder(Appointment, 'a')
      .select('a.date', 'date')
      .addSelect('COUNT(*)', 'count')
      .where('a.businessId = :businessId', { businessId })
      .andWhere('a.date < :before', { before })
      .andWhere('a.patientDocument NOT LIKE :mark', { mark: `${ANON_MARK}%` })
      .groupBy('a.date')
      .getRawMany<{ date: string; count: string }>();
    return {
      before,
      days: perDay.length,
      appointments: perDay.reduce((total, d) => total + Number(d.count), 0),
      tickets: 0,
    };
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
  return {
    ofAppointment: appointmentKey(
      row.date,
      row.patientDocument,
      professionalId,
      row.startsAt,
    ),
    ofPatient: patientKey(row.date, row.patientDocument, row.startsAt),
  };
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
