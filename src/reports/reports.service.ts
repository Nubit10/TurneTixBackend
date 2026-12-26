import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { unconfirmedCloseOf } from '../history/helpers/history';
import { MAX_ROWS, type Period } from '../history/helpers/period';
import { HistoryService, type Scope } from '../history/history.service';
import { Office } from '../offices/entities/office.entity';
import { Professional } from '../professionals/entities/professional.entity';
import { Room } from '../rooms/entities/room.entity';
import { HeavyQueriesService } from '../security/heavy-queries.service';
import { Service } from '../services/entities/service.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import { ReportQueryDto } from './dto/report-query.dto';
import {
  byProfessional,
  documentOf,
  NONE,
  summarize,
  type TicketGroup,
} from './helpers/report';

/**
 * SPEC-62, regla 10: la sala de su fila de admisión o, si no tiene, la de su
 * consultorio.
 */
const ROOM_OF_TICKET =
  'COALESCE(t.roomId, (SELECT o."roomId" FROM offices o WHERE o.id = t.officeId))';

interface RawGroup {
  professionalId: string | null;
  serviceId: string;
  status: TicketStatus;
  count: string;
  called: string;
  waitSeconds: string | null;
}

/**
 * Reportes (SPEC-27): los turnos de un periodo con los nombres puestos y sus
 * resúmenes. El PDF lo arma el navegador con esta respuesta (D1).
 */
@Injectable()
export class ReportsService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly history: HistoryService,
    private readonly heavyQueries: HeavyQueriesService,
  ) {}

  async tickets(
    user: AuthenticatedUser,
    query: ReportQueryDto,
    ip: string | null,
    response?: { setHeader(name: string, value: string): unknown },
  ) {
    const scope = await this.history.scopeOf(user);
    const period = this.history.period(scope, query, 'today');
    const result = await this.heavyQueries.run(
      'history',
      { userId: user.id, ip },
      () => this.read(scope, period, query),
      response,
    );
    await this.history.audit(user, ip, {
      seccion: 'reports',
      ...period,
      serviceId: query.serviceId,
      officeId: query.officeId,
      roomId: query.roomId,
      floor: query.floor,
      professionalId: query.professionalId,
      status: query.status,
      filas: result.rows.length,
      truncated: result.truncated,
    });
    return result;
  }

  /** Los mismos filtros para las filas y los conteos. */
  private filtered(scope: Scope, period: Period, query: ReportQueryDto) {
    const q = this.manager
      .createQueryBuilder(Ticket, 't')
      .where('t.businessId = :businessId', { businessId: scope.businessId })
      .andWhere('t.date BETWEEN :from AND :to', period);
    if (query.serviceId)
      q.andWhere('t.serviceId = :serviceId', { serviceId: query.serviceId });
    if (query.officeId)
      q.andWhere('t.officeId = :officeId', { officeId: query.officeId });
    if (query.professionalId)
      q.andWhere('t.professionalId = :professionalId', {
        professionalId: query.professionalId,
      });
    if (query.roomId)
      q.andWhere(`${ROOM_OF_TICKET} = :roomId`, { roomId: query.roomId });
    if (query.floor)
      q.andWhere(
        `${ROOM_OF_TICKET} IN (SELECT r.id FROM rooms r WHERE r."businessId" = :businessId AND r.floor = :floor)`,
        { floor: query.floor },
      );
    if (query.status)
      q.andWhere('t.status = :status', { status: query.status });
    return q;
  }

  /** Una lectura tras otra. */
  private async read(scope: Scope, period: Period, query: ReportQueryDto) {
    const tickets = await this.filtered(scope, period, query)
      .leftJoin('t.appointment', 'a')
      .addSelect(['a.id', 'a.documentType', 'a.patientDocument', 'a.procedure'])
      .orderBy('t.date', 'DESC')
      .addOrderBy('t.arrivedAt', 'ASC')
      .addOrderBy('t.id', 'ASC')
      .limit(MAX_ROWS + 1)
      .getMany();

    // Los conteos, de TODO el periodo filtrado (D2): no se recortan.
    const raw = await this.filtered(scope, period, query)
      .select('t.professionalId', 'professionalId')
      .addSelect('t.serviceId', 'serviceId')
      .addSelect('t.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .addSelect(
        'COUNT(*) FILTER (WHERE t.firstCalledAt >= t.arrivedAt)',
        'called',
      )
      .addSelect(
        'SUM(EXTRACT(EPOCH FROM t.firstCalledAt - t.arrivedAt)) FILTER (WHERE t.firstCalledAt >= t.arrivedAt)',
        'waitSeconds',
      )
      .groupBy('t.professionalId')
      .addGroupBy('t.serviceId')
      .addGroupBy('t.status')
      .getRawMany<RawGroup>();
    const groups: TicketGroup[] = raw.map((g) => ({
      professionalId: g.professionalId,
      serviceId: g.serviceId,
      status: g.status,
      count: Number(g.count),
      called: Number(g.called),
      waitSeconds: Number(g.waitSeconds ?? 0),
    }));

    const { businessId } = scope;
    const names = async <T extends { id: string; name: string }>(
      entity: new () => T,
    ) =>
      new Map(
        (
          await this.manager.find(entity, {
            where: { businessId } as never,
            select: { id: true, name: true } as never,
          })
        ).map((x) => [x.id, x.name]),
      );
    const professionals = await names(Professional);
    const services = await names(Service);
    const offices = new Map(
      (
        await this.manager.find(Office, {
          where: { businessId },
          select: { id: true, name: true, roomId: true },
        })
      ).map((o) => [o.id, o]),
    );
    const rooms = new Map(
      (await this.manager.findBy(Room, { businessId })).map((r) => [r.id, r]),
    );
    const placeOf = (t: Ticket) => {
      const id = t.roomId ?? offices.get(t.officeId ?? '')?.roomId;
      const room = id ? rooms.get(id) : undefined;
      return {
        roomId: room?.id ?? null,
        room: room?.name ?? NONE,
        floor: room?.floor ?? null,
      };
    };
    const recalls = await this.history.recalls(scope, period);

    const shown = tickets.slice(0, MAX_ROWS);
    return {
      from: period.from,
      to: period.to,
      rows: shown.map((t) => ({
        ticketId: t.id,
        date: t.date,
        status: t.status,
        arrivedAt: t.arrivedAt,
        firstCalledAt: t.firstCalledAt,
        servedAt: t.servedAt,
        closedAt: t.closedAt,
        patient: t.patientName?.trim() || 'Sin nombre',
        document: documentOf(t.appointment ?? null),
        professionalId: t.professionalId,
        professional: t.professionalId
          ? (professionals.get(t.professionalId) ?? NONE)
          : NONE,
        serviceId: t.serviceId,
        service: services.get(t.serviceId) ?? NONE,
        officeId: t.officeId,
        // El consultorio se pone al LLAMAR: sin él, nunca se llamó.
        office: t.officeId
          ? (offices.get(t.officeId)?.name ?? NONE)
          : 'Sin llamar',
        ...placeOf(t),
        procedure: t.appointment?.procedure?.trim() || NONE,
        recalls: recalls.get(t.id) ?? NONE,
        unconfirmedClose: unconfirmedCloseOf(t),
      })),
      summary: summarize(groups),
      byProfessional: byProfessional(groups, { professionals, services }),
      truncated: tickets.length > MAX_ROWS,
    };
  }
}
