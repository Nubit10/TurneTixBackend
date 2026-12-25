import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import {
  Between,
  EntityManager,
  type EntityTarget,
  type FindOptionsWhere,
  Not,
  type ObjectLiteral,
} from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import {
  addDays,
  instantOf,
  todayIn,
  wallClockOf,
} from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { Professional } from '../professionals/entities/professional.entity';
import { SecurityEvent } from '../security/entities/security-event.entity';
import { HeavyQueriesService } from '../security/heavy-queries.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { SettingsService } from '../settings/settings.service';
import { Ticket } from '../tickets/entities/ticket.entity';
import { HistoryQueryDto } from './dto/history-query.dto';
import {
  currentTicketByAppointment,
  doctorsByDay,
  type HistoryStatus,
  type HistoryTicket,
  historyStatusOf,
  unconfirmedCloseOf,
} from './helpers/history';
import { boundPeriod, MAX_READ, MAX_ROWS, type Period } from './helpers/period';
import { markOf, recallTexts } from './helpers/recalls';

const APPOINTMENT_COLUMNS = [
  'id',
  'date',
  'startsAt',
  'status',
  'patientName',
  'patientDocument',
  'documentType',
  'professionalId',
  'serviceId',
  'previousProfessionalId',
] as const satisfies ReadonlyArray<keyof Appointment>;
type AppointmentRow = Pick<Appointment, (typeof APPOINTMENT_COLUMNS)[number]>;

const TICKET_COLUMNS = [
  'id',
  'appointmentId',
  'professionalId',
  'officeId',
  'status',
  'date',
  'arrivedAt',
  'firstCalledAt',
  'autoClosed',
  'closedBy',
] as const satisfies ReadonlyArray<keyof Ticket>;
type TicketRow = Pick<Ticket, (typeof TICKET_COLUMNS)[number]>;

/** Lo que el Historial y los Reportes comparten de un negocio. */
export interface Scope {
  businessId: string;
  timeZone: string;
}

/**
 * El Historial de turnos (SPEC-27): citas del periodo y cómo terminaron, y
 * los médicos por día. Solo lee. También da a los Reportes el periodo, los
 * rellamados y el registro de la consulta.
 */
@Injectable()
export class HistoryService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly heavyQueries: HeavyQueriesService,
    private readonly securityEvents: SecurityEventsService,
    private readonly settings: SettingsService,
  ) {}

  async scopeOf(user: AuthenticatedUser): Promise<Scope> {
    const businessId = requireBusiness(user);
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    return { businessId, timeZone };
  }

  period(
    scope: Scope,
    asked: { from?: string; to?: string },
    empty: 'today' | 'yesterday',
  ): Period {
    return boundPeriod(asked, todayIn(scope.timeZone), empty);
  }

  /** Los textos de rellamados del periodo, en UNA lectura (D3). */
  async recalls(scope: Scope, period: Period): Promise<Map<string, string>> {
    const events = await this.manager.find(SecurityEvent, {
      where: {
        businessId: scope.businessId,
        type: EVENTS.TURNO_RECUPERADO,
        success: true,
        occurredAt: Between(
          instantOf(period.from, '00:00', scope.timeZone),
          instantOf(addDays(period.to, 1), '00:00', scope.timeZone),
        ),
      },
      select: { id: true, occurredAt: true, detail: true },
    });
    const marks = events.flatMap((e) => {
      const mark = markOf(e);
      return mark ? [mark] : [];
    });
    return recallTexts(marks, scope.timeZone);
  }

  /** Varios días de pacientes es una extracción: queda en auditoría. */
  async audit(
    user: AuthenticatedUser,
    ip: string | null,
    detail: Record<string, unknown> & Period,
  ) {
    if (detail.from === detail.to) return;
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.HISTORICO_CONSULTADO,
      success: true,
      identifier: user.username,
      detail,
    });
  }

  async history(
    user: AuthenticatedUser,
    query: HistoryQueryDto,
    ip: string | null,
    response?: { setHeader(name: string, value: string): unknown },
  ) {
    const scope = await this.scopeOf(user);
    const period = this.period(scope, query, 'yesterday');
    const result = await this.heavyQueries.run(
      'history',
      { userId: user.id, ip },
      () => this.read(scope, period, query),
      response,
    );
    await this.audit(user, ip, {
      seccion: 'history',
      ...period,
      professionalId: query.professionalId,
      serviceId: query.serviceId,
      status: query.status,
      filas: result.appointments.length,
      truncated: result.truncated,
    });
    return result;
  }

  /** Solo esas columnas, sin armar la entidad. */
  private rowsOf<Row>(
    entity: EntityTarget<ObjectLiteral>,
    columns: ReadonlyArray<keyof Row & string>,
    where: FindOptionsWhere<ObjectLiteral>,
  ) {
    const q = this.manager.createQueryBuilder(entity, 'x').select([]);
    for (const column of columns) q.addSelect(`x.${column}`, column);
    return q.where(where);
  }

  /** Una lectura tras otra, una sola por periodo (no día por día). */
  private async read(scope: Scope, period: Period, query: HistoryQueryDto) {
    const { businessId, timeZone } = scope;
    const filters = {
      ...(query.professionalId ? { professionalId: query.professionalId } : {}),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    };
    // Filas sueltas y solo lo que se usa: 40 000 entidades completas tenían
    // ocupado el proceso casi dos segundos, y con él a todos los demás.
    const appointments = await this.rowsOf<AppointmentRow>(
      Appointment,
      APPOINTMENT_COLUMNS,
      {
        businessId,
        date: Between(period.from, period.to),
        status: Not(AppointmentStatus.CANCELLED),
        ...filters,
      },
    )
      .orderBy('x.startsAt', 'DESC')
      .addOrderBy('x.id', 'ASC')
      .limit(MAX_READ + 1)
      .getRawMany<AppointmentRow>();
    const tickets = await this.rowsOf<TicketRow>(Ticket, TICKET_COLUMNS, {
      businessId,
      date: Between(period.from, period.to),
      ...filters,
    })
      .limit(MAX_READ + 1)
      .getRawMany<TicketRow>();
    const professionals = await this.manager.find(Professional, {
      where: { businessId },
      select: { id: true, officeId: true },
    });
    const hours = await this.settings.ofBusiness(businessId);
    const recalls = await this.recalls(scope, period);

    const incomplete =
      appointments.length > MAX_READ || tickets.length > MAX_READ;
    const officeOf = new Map(professionals.map((p) => [p.id, p.officeId]));
    const historyTickets = tickets.map((t): HistoryTicket & TicketRow => ({
      ...t,
      arrivalTime: wallClockOf(t.arrivedAt, timeZone).time,
    }));
    const current = currentTicketByAppointment(historyTickets);

    const rows = appointments.slice(0, MAX_READ).map((a) => {
      const ticket = current.get(a.id);
      const status: HistoryStatus = historyStatusOf(a, ticket);
      return {
        appointmentId: a.id,
        date: a.date,
        time: wallClockOf(a.startsAt, timeZone).time,
        startsAt: a.startsAt,
        patientName: a.patientName,
        patientDocument: a.patientDocument,
        documentType: a.documentType,
        professionalId: a.professionalId,
        serviceId: a.serviceId,
        officeId: ticket?.officeId ?? officeOf.get(a.professionalId) ?? null,
        status,
        arrivedAt: ticket?.arrivedAt ?? null,
        firstCalledAt: ticket?.firstCalledAt ?? null,
        recalls: (ticket && recalls.get(ticket.id)) ?? null,
        movedFrom: a.previousProfessionalId ?? null,
        unconfirmedClose: unconfirmedCloseOf(ticket),
      };
    });
    const shown = rows.filter(
      (r) => !query.status || r.status === query.status,
    );
    return {
      from: period.from,
      to: period.to,
      appointments: shown.slice(0, MAX_ROWS),
      // El filtro de estado no recorta a los médicos: se cuentan sobre el día.
      doctorsByDay: doctorsByDay(rows, historyTickets, hours),
      truncated: incomplete || shown.length > MAX_ROWS,
    };
  }
}
