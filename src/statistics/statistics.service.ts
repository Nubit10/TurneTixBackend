import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, SelectQueryBuilder } from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { User } from '../auth/entities/user.entity';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { daysIn, type Period } from '../history/helpers/period';
import { HistoryService, type Scope } from '../history/history.service';
import { Professional } from '../professionals/entities/professional.entity';
import { HeavyQueriesService } from '../security/heavy-queries.service';
import { Service } from '../services/entities/service.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { IN_ROOM } from '../tickets/interfaces/ticket-status';
import { StatisticsQueryDto } from './dto/statistics-query.dto';
import {
  byKey,
  byVolume,
  fillDays,
  hasActivity,
  indicatorsOf,
  NONE,
  oneDecimal,
  type RawAppointmentRow,
  type RawTicketRow,
} from './helpers/indicators';

const UUID =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

/** Espera: del registro de llegada al PRIMER llamado (regla 11). */
const WAIT = `CASE WHEN t.status <> 'CANCELLED' AND t.firstCalledAt >= t.arrivedAt
  THEN EXTRACT(EPOCH FROM t.firstCalledAt - t.arrivedAt) / 60 END`;

/**
 * Atención: del primer llamado al cierre, solo atendidos y SIN los cerrados
 * sin confirmar (regla 12, D2): su cierre es el del siguiente llamado o el
 * del fin de jornada, no el fin de la consulta.
 */
const SERVICE = `CASE WHEN t.status = 'ATTENDED' AND t.autoClosed = false
  AND t.closedAt >= t.firstCalledAt
  THEN EXTRACT(EPOCH FROM t.closedAt - t.firstCalledAt) / 60 END`;

/**
 * Funcionario de ventanilla al que se apunta el turno (regla 16): quien lo
 * cerró y, si no consta, quien lo llamó. Los cierres del sistema no se
 * apuntan a nadie.
 */
const COUNTER_USER = `CASE WHEN t.autoClosed = true THEN NULL
  WHEN t.closedBy ~ '${UUID}' THEN CAST(t.closedBy AS uuid)
  ELSE t.calledBy END`;

const IN_ROOM_SQL = IN_ROOM.map((s) => `'${s}'`).join(', ');

/**
 * Estadísticas (SPEC-29): cómo está funcionando la atención en un periodo.
 * Todo se cuenta en la base; la respuesta tiene tamaño fijo y ningún dato de
 * paciente, así que no se registra en auditoría (regla 22).
 */
@Injectable()
export class StatisticsService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly history: HistoryService,
    private readonly heavyQueries: HeavyQueriesService,
  ) {}

  async statistics(
    user: AuthenticatedUser,
    query: StatisticsQueryDto,
    ip: string | null,
    response?: { setHeader(name: string, value: string): unknown },
  ) {
    const scope = await this.history.scopeOf(user);
    const period = this.history.period(scope, query, 'today');
    return this.heavyQueries.run(
      'statistics',
      { userId: user.id, ip },
      () => this.read(scope, period, query),
      response,
    );
  }

  /** Turnos del negocio y el periodo, con los filtros. */
  private tickets(scope: Scope, period: Period, query: StatisticsQueryDto) {
    const q = this.manager
      .createQueryBuilder(Ticket, 't')
      .where('t.businessId = :businessId', { businessId: scope.businessId })
      .andWhere('t.date BETWEEN :from AND :to', period);
    if (query.serviceId)
      q.andWhere('t.serviceId = :serviceId', { serviceId: query.serviceId });
    if (query.professionalId)
      q.andWhere('t.professionalId = :professionalId', {
        professionalId: query.professionalId,
      });
    return q;
  }

  /** Citas del negocio y el periodo, con los filtros. */
  private appointments(
    scope: Scope,
    period: Period,
    query: StatisticsQueryDto,
  ) {
    const q = this.manager
      .createQueryBuilder(Appointment, 'a')
      .where('a.businessId = :businessId', { businessId: scope.businessId })
      .andWhere('a.date BETWEEN :from AND :to', period)
      .andWhere('a.status <> :cancelled', {
        cancelled: AppointmentStatus.CANCELLED,
      });
    if (query.serviceId)
      q.andWhere('a.serviceId = :serviceId', { serviceId: query.serviceId });
    if (query.professionalId)
      q.andWhere('a.professionalId = :professionalId', {
        professionalId: query.professionalId,
      });
    return q;
  }

  /** Las cifras de turnos agrupadas por `key` (o una sola fila si no hay). */
  private ticketFigures(
    q: SelectQueryBuilder<Ticket>,
    key: string | null,
  ): Promise<RawTicketRow[]> {
    q.select(key ?? 'NULL', 'key')
      .addSelect(`COUNT(*) FILTER (WHERE t.status <> 'CANCELLED')`, 'tickets')
      .addSelect(`COUNT(*) FILTER (WHERE t.status = 'ATTENDED')`, 'attended')
      .addSelect(`COUNT(*) FILTER (WHERE t.status = 'ABSENT')`, 'absent')
      .addSelect(
        `COUNT(*) FILTER (WHERE t.status IN (${IN_ROOM_SQL}))`,
        'pending',
      )
      .addSelect(`COUNT(*) FILTER (WHERE t.status = 'CANCELLED')`, 'cancelled')
      .addSelect(
        `COUNT(*) FILTER (WHERE t.status = 'ATTENDED' AND t.autoClosed = true)`,
        'autoClosed',
      )
      .addSelect(`AVG(${WAIT})`, 'waitAvg')
      .addSelect(
        `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${WAIT})`,
        'waitMedian',
      )
      .addSelect(
        `percentile_cont(0.9) WITHIN GROUP (ORDER BY ${WAIT})`,
        'waitP90',
      )
      .addSelect(`COUNT(${WAIT})`, 'waitSamples')
      .addSelect(`AVG(${SERVICE})`, 'serviceAvg')
      .addSelect(
        `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${SERVICE})`,
        'serviceMedian',
      )
      .addSelect(
        `percentile_cont(0.9) WITHIN GROUP (ORDER BY ${SERVICE})`,
        'serviceP90',
      )
      .addSelect(`COUNT(${SERVICE})`, 'serviceSamples');
    if (key) q.groupBy(key);
    return q.getRawMany<RawTicketRow>();
  }

  /**
   * Citas agendadas e inasistencia (regla 8): sin llegada y con la hora ya
   * pasada. A media mañana no cuenta a los de la tarde.
   */
  private appointmentFigures(
    q: SelectQueryBuilder<Appointment>,
    key: string | null,
  ): Promise<RawAppointmentRow[]> {
    q.select(key ?? 'NULL', 'key')
      .addSelect('COUNT(*)', 'appointments')
      .addSelect(
        `COUNT(*) FILTER (WHERE a.status = :scheduled AND a.startsAt < now())`,
        'noShows',
      )
      .setParameter('scheduled', AppointmentStatus.SCHEDULED);
    if (key) q.groupBy(key);
    return q.getRawMany<RawAppointmentRow>();
  }

  /** Una lectura tras otra (no en paralelo): un solo cupo de la base. */
  private async read(scope: Scope, period: Period, query: StatisticsQueryDto) {
    const t = () => this.tickets(scope, period, query);
    const a = () => this.appointments(scope, period, query);

    const [ticketTotal] = await this.ticketFigures(t(), null);
    const [appointmentTotal] = await this.appointmentFigures(a(), null);

    const ticketsByService = byKey(
      await this.ticketFigures(t(), 't.serviceId'),
    );
    const appointmentsByService = byKey(
      await this.appointmentFigures(a(), 'a.serviceId'),
    );

    // El médico DEL TURNO (el que atendió); la inasistencia, al de la cita.
    const ticketsByProfessional = byKey(
      await this.ticketFigures(
        t().andWhere('t.professionalId IS NOT NULL'),
        't.professionalId',
      ),
    );
    const appointmentsByProfessional = byKey(
      await this.appointmentFigures(a(), 'a.professionalId'),
    );

    // Ventanilla: turnos sin médico (SPEC-28).
    const byCounter = (
      await this.ticketFigures(
        t().andWhere('t.professionalId IS NULL'),
        COUNTER_USER,
      )
    ).filter((row) => row.key !== null);

    const ticketsByDay = byKey(await this.ticketFigures(t(), 't.date'));
    const appointmentsByDay = byKey(
      await this.appointmentFigures(a(), 'a.date'),
    );

    // Hora local de llegada (D3), solo las horas con llegadas.
    const byHour = await t()
      .select(
        'CAST(EXTRACT(HOUR FROM t.arrivedAt AT TIME ZONE :timeZone) AS int)',
        'hour',
      )
      .addSelect('COUNT(*)', 'arrivals')
      .addSelect(`AVG(${WAIT})`, 'waitAvg')
      .andWhere(`t.status <> 'CANCELLED'`)
      .setParameter('timeZone', scope.timeZone)
      .groupBy('"hour"')
      .orderBy('"hour"')
      .getRawMany<{
        hour: number | string;
        arrivals: string;
        waitAvg: string | null;
      }>();

    const names = await this.names(scope, byCounter);

    const services = [
      ...new Set([...ticketsByService.keys(), ...appointmentsByService.keys()]),
    ]
      .filter((id): id is string => id !== null)
      .map((serviceId) => ({
        serviceId,
        name: names.services.get(serviceId) ?? NONE,
        ...indicatorsOf(
          ticketsByService.get(serviceId),
          appointmentsByService.get(serviceId),
        ),
      }))
      .filter(hasActivity)
      .sort(byVolume);

    const professionals = [
      ...new Set([
        ...ticketsByProfessional.keys(),
        ...appointmentsByProfessional.keys(),
      ]),
    ]
      .filter((id): id is string => id !== null)
      .map((professionalId) => ({
        professionalId,
        name: names.professionals.get(professionalId) ?? NONE,
        ...indicatorsOf(
          ticketsByProfessional.get(professionalId),
          appointmentsByProfessional.get(professionalId),
        ),
      }))
      .filter(hasActivity)
      .sort(byVolume);

    const counterUsers = byCounter
      .map((row) => {
        const figures = indicatorsOf(row, undefined);
        return {
          userId: row.key as string,
          name: names.users.get(row.key as string) ?? NONE,
          tickets: figures.tickets,
          attended: figures.attended,
          absent: figures.absent,
          attendedPercent: figures.attendedPercent,
          waitMin: figures.waitMin,
          serviceMin: figures.serviceMin,
        };
      })
      .filter((row) => row.tickets > 0)
      .sort(byVolume);

    return {
      period: { ...period, days: daysIn(period.from, period.to) },
      total: indicatorsOf(ticketTotal, appointmentTotal),
      byService: services,
      byProfessional: professionals,
      byCounterUser: counterUsers,
      byDay: fillDays(period.from, period.to, ticketsByDay, appointmentsByDay),
      byHour: byHour.map((row) => ({
        hour: Number(row.hour),
        arrivals: Number(row.arrivals),
        waitAvgMin: oneDecimal(row.waitAvg),
      })),
    };
  }

  /** Los nombres vigentes del negocio (regla 19). */
  private async names(scope: Scope, counter: readonly RawTicketRow[]) {
    const { businessId } = scope;
    const services = await this.manager.find(Service, {
      where: { businessId },
      select: { id: true, name: true },
    });
    const professionals = await this.manager.find(Professional, {
      where: { businessId },
      select: { id: true, name: true },
    });
    const userIds = counter.map((row) => row.key as string);
    const users = userIds.length
      ? await this.manager
          .createQueryBuilder(User, 'u')
          .select(['u.id', 'u.fullName'])
          // Salen de los turnos de este negocio. Quien lleva varias sedes también
          // llama aquí, aunque su cuenta sea de otra (SPEC-65).
          .where('u.id IN (:...userIds)', { userIds })
          .getMany()
      : [];
    return {
      services: new Map(services.map((s) => [s.id, s.name])),
      professionals: new Map(professionals.map((p) => [p.id, p.name])),
      users: new Map(users.map((u) => [u.id, u.fullName])),
    };
  }
}
