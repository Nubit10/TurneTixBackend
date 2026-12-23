import { IssueTicketDto } from './dto/counter.dto';
import { personKey, personNames } from '../admissions/helpers/admission-rules';
import {
  patientRef,
  publicName,
  ticketIdentity,
} from '../tickets/helpers/ticket-order';
import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  In,
  IsNull,
  Not,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { todayIn } from '../appointments/helpers/local-time';
import { User } from '../auth/entities/user.entity';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { BoardService } from '../board/board.service';
import { calledSlot } from '../board/helpers/board-photo';
import { Business } from '../businesses/entities/business.entity';
import { Office } from '../offices/entities/office.entity';
import {
  effectiveNumber,
  officeOnScreen,
} from '../offices/helpers/office-number';
import { Professional } from '../professionals/entities/professional.entity';
import {
  type RealtimeEvent,
  seatOf,
} from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import {
  EVENTS,
  SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Service } from '../services/entities/service.entity';
import { QueueMode } from '../services/interfaces/queue-mode';
import { voiceIdOf } from '../settings/helpers/voice';
import { Ticket } from '../tickets/entities/ticket.entity';
import {
  closeData,
  CloseStatus,
  correctionData,
  decideClose,
  decideRepeat,
  OPEN,
} from '../tickets/helpers/calls';
import { IN_ROOM, TicketStatus } from '../tickets/interfaces/ticket-status';
import { TICKET_NOT_FOUND, TicketsService } from '../tickets/tickets.service';
import {
  counterFits,
  isForeign,
  NOBODY_WAITING,
  occupiedMessage,
  requireCompatibleCounter,
  requireIssuable,
  requireOwnCounterTicket,
  requireShared,
  waitingMinutes,
} from './helpers/counter-rules';

const SERVICE_NOT_FOUND = 'El servicio indicado no existe.';
const OFFICE_NOT_FOUND = 'El punto de atención indicado no existe.';

/** Choques pasajeros de PostgreSQL: serialización, deadlock, candado ocupado. */
const TRANSIENT = new Set(['40001', '40P01', '55P03']);

/** El nombre de la persona; null en un turno viejo, que se entregó sin él. */
const patientNameOf = (ticket: Ticket) => ticket.patientName?.trim() || null;

/** El turno como lo ve la ventanilla: con la persona (SPEC-42). */
export function toCounterTicket(ticket: Ticket, now = new Date()) {
  return {
    id: ticket.id,
    ...ticketIdentity(ticket),
    patientName: patientNameOf(ticket),
    status: ticket.status,
    serviceId: ticket.serviceId,
    officeId: ticket.officeId,
    arrivedAt: ticket.arrivedAt.toISOString(),
    // La espera se mide hasta el PRIMER llamado (o hasta ahora, si espera).
    waitingMinutes: waitingMinutes(
      ticket.arrivedAt,
      ticket.firstCalledAt ?? now,
    ),
    timesCalled: ticket.timesCalled,
    firstCalledAt: ticket.firstCalledAt?.toISOString() ?? null,
    calledAt: ticket.calledAt?.toISOString() ?? null,
    closedAt: ticket.closedAt?.toISOString() ?? null,
    autoClosed: ticket.autoClosed,
  };
}

interface Where {
  businessId: string;
  today: string;
}

/**
 * La ventanilla (SPEC-28): entregar turnos sin cita y llamarlos desde una
 * ventanilla. Todo llamado va bajo el candado de la ventanilla y el de la
 * fila compartida del servicio, en ese orden (nunca al revés: sin abrazos).
 */
@Injectable()
export class CounterService {
  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    private readonly tickets: TicketsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
    private readonly board: BoardService,
  ) {}

  private get manager(): EntityManager {
    return this.ticketRepository.manager;
  }

  // --- Entregar ---

  /** `GET /walk-in-tickets/services`: los de ventanilla activos y cuántos esperan. */
  async issuableServices(user: AuthenticatedUser) {
    const where = await this.where(user);
    const services = await this.manager.find(Service, {
      where: {
        businessId: where.businessId,
        queueMode: QueueMode.SHARED,
        isActive: true,
        // SPEC-36: Admisiones se registra y se llama en su propia pantalla.
        isAdmissions: false,
      },
      order: { name: 'ASC' },
    });
    const counts = await this.waitingCounts(where, services);
    return services.map((s) => ({
      id: s.id,
      name: s.name,
      waiting: counts.get(s.id) ?? 0,
    }));
  }

  /**
   * `POST /walk-in-tickets`. `allowRepeated`: las integraciones no preguntan
   * por la misma persona (SPEC-42, regla 10).
   */
  async issue(
    user: AuthenticatedUser,
    dto: IssueTicketDto,
    ip: string | null,
    allowRepeated = false,
  ) {
    const where = await this.where(user);
    // SPEC-42: los dos, con la forma de admisiones.
    const names = personNames(dto.firstName, dto.lastName);
    if ('problem' in names) throw new BadRequestException(names.problem);
    const service = await this.serviceOf(where.businessId, dto.serviceId);
    requireIssuable(service);
    const fullName = `${names.firstName} ${names.lastName}`;
    const ticket = await this.transaction(async (m) => {
      if (!dto.confirmDuplicate && !allowRepeated) {
        // El candado de la fila: un doble toque no se cuela.
        await this.lock(m, `tickets:shared:${service.id}`);
        await this.requireNotWaiting(m, where, service, fullName);
      }
      return this.tickets.createWalkIn(m, {
        businessId: where.businessId,
        date: where.today,
        service,
        person: {
          patientName: fullName,
          patientFirstName: names.firstName,
          roomId: null,
          registeredBy: user.id,
        },
      });
    });
    await this.record(EVENTS.TURNO_GENERADO, user, ip, ticket, {
      servicioId: service.id,
      origen: 'ventanilla',
      ...(dto.confirmDuplicate ? { repetidoConfirmado: true } : {}),
    });
    // Las otras ventanillas lo ven sin pulsar nada.
    this.realtime.publish(
      where.businessId,
      { type: 'queue.changed', serviceId: service.id, professionalId: null },
      { type: 'board.changed' },
    );
    const { timeZone } = await this.businessOf(where.businessId);
    return {
      ticket: toCounterTicket(ticket),
      receipt: await this.tickets.receipt(ticket, timeZone),
    };
  }

  // --- La ventanilla ---

  /** `GET /counter/options`: servicios de ventanilla y sus ventanillas en uso. */
  async options(user: AuthenticatedUser) {
    const where = await this.where(user);
    const [services, offices] = await Promise.all([
      this.manager.find(Service, {
        where: {
          businessId: where.businessId,
          queueMode: QueueMode.SHARED,
          isActive: true,
          isAdmissions: false,
        },
        order: { name: 'ASC' },
      }),
      this.manager.find(Office, {
        // Los puestos de admisión son del servicio Admisiones: `counterFits`
        // los deja fuera (SPEC-38: una ventanilla también puede tener sala).
        where: {
          businessId: where.businessId,
          isActive: true,
        },
        order: { name: 'ASC' },
      }),
    ]);
    const counts = await this.waitingCounts(where, services);
    return services.map((s) => ({
      id: s.id,
      name: s.name,
      waiting: counts.get(s.id) ?? 0,
      offices: offices
        .filter((o) => counterFits(s, o))
        .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))
        .map((o) => ({
          id: o.id,
          name: o.name,
          number: effectiveNumber(o),
          generic: o.serviceId === null,
        })),
    }));
  }

  /** `GET /counter`: la fila del servicio y el turno abierto de ESTA cuenta ahí. */
  async desk(user: AuthenticatedUser, serviceId: string, officeId: string) {
    const where = await this.where(user);
    const { service, office } = await this.pair(where, serviceId, officeId);
    const [queue, open] = await Promise.all([
      this.tickets.sharedQueueOf(where.businessId, service.id, where.today),
      this.openOf(this.manager, where, office.id, user.id),
    ]);
    const now = new Date();
    return {
      service: { id: service.id, name: service.name },
      office: {
        id: office.id,
        name: office.name,
        number: effectiveNumber(office),
      },
      waiting: queue.map((t) => ({
        id: t.id,
        ...ticketIdentity(t),
        patientName: patientNameOf(t),
        arrivedAt: t.arrivedAt.toISOString(),
        waitingMinutes: waitingMinutes(t.arrivedAt, now),
      })),
      open: open ? toCounterTicket(open, now) : null,
    };
  }

  /** `POST /counter/next`: cierra el suyo (atendido) y llama al primero. */
  async next(
    user: AuthenticatedUser,
    body: { serviceId: string; officeId: string; openTicketId: string | null },
    ip: string | null,
  ) {
    const where = await this.where(user);
    const { service, office } = await this.pair(
      where,
      body.serviceId,
      body.officeId,
    );

    const done = await this.transaction(async (m) => {
      await this.lock(m, `tickets:counter:${office.id}`);
      await this.lock(m, `tickets:shared:${service.id}`);
      await this.requireFree(m, where, office, user.id);
      const open = await this.openOf(m, where, office.id, user.id);
      if (open && open.id !== body.openTicketId)
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: 'stale_screen',
          message: `Ya llamaste a ${patientRef(open)} y sigue en atención. Cierra o repite ese llamado antes de llamar al siguiente.`,
          openTicket: toCounterTicket(open),
        });

      const queue = await this.tickets.sharedQueueOf(
        where.businessId,
        service.id,
        where.today,
        m,
      );
      const candidate = queue[0];
      if (!candidate) return null;
      const now = new Date();
      const claimed = await m
        .createQueryBuilder()
        .update(Ticket)
        .set({
          status: TicketStatus.CALLED,
          officeId: office.id,
          calledBy: user.id,
          calledAt: now,
          firstCalledAt: now,
          timesCalled: () => '"timesCalled" + 1',
        })
        .where('id = :id', { id: candidate.id })
        .andWhere('status = :waiting', { waiting: TicketStatus.WAITING })
        .execute();
      if (!claimed.affected) return null;
      // Atiende a uno a la vez: SU anterior se da por atendido.
      let closed: Ticket | null = null;
      if (open) {
        await this.tickets.closeAutomatically(m, open.id, now, null);
        closed = await m.findOneByOrFail(Ticket, { id: open.id });
      }
      return {
        ticket: await m.findOneByOrFail(Ticket, { id: candidate.id }),
        closed,
      };
    });

    if (!done) throw new NotFoundException(NOBODY_WAITING);
    await this.record(EVENTS.TURNO_LLAMADO, user, ip, done.ticket, {
      ticketId: done.ticket.id,
      ventanilla: office.name,
      vecesLlamado: done.ticket.timesCalled,
    });
    await this.announce(where.businessId, done.ticket, false);
    this.realtime.publish(where.businessId, {
      type: 'queue.changed',
      serviceId: service.id,
      professionalId: null,
    });
    return {
      ticket: toCounterTicket(done.ticket),
      closed: done.closed ? toCounterTicket(done.closed) : null,
    };
  }

  /** `POST /counter/tickets/:id/repeat`. */
  async repeat(
    user: AuthenticatedUser,
    id: string,
    seen: number | undefined,
    ip: string | null,
  ) {
    const where = await this.where(user);
    const ticket = await this.own(where, id, user.id);
    if (decideRepeat(ticket, seen, where.today) === 'already')
      return { ticket: toCounterTicket(ticket), alreadyApplied: true };
    if (ticket.officeId) {
      // No se vuelve a anunciar desde una ventanilla que ya no está en uso.
      const office = await this.officeOf(where.businessId, ticket.officeId);
      const service = await this.serviceOf(where.businessId, ticket.serviceId);
      requireCompatibleCounter(service, office);
    }

    const update = this.ticketRepository
      .createQueryBuilder()
      .update(Ticket)
      .set({ timesCalled: () => '"timesCalled" + 1', calledAt: new Date() })
      .where('id = :id', { id })
      .andWhere('status IN (:...open)', { open: OPEN });
    if (seen !== undefined) update.andWhere('"timesCalled" = :seen', { seen });
    const result = await update.execute();
    const after = await this.ticketRepository.findOneByOrFail({ id });
    if (!result.affected) {
      decideRepeat(after, seen, where.today);
      return { ticket: toCounterTicket(after), alreadyApplied: true };
    }
    await this.record(EVENTS.TURNO_REPETIDO, user, ip, after, {
      ticketId: after.id,
      vecesLlamado: after.timesCalled,
    });
    await this.announce(where.businessId, after, true);
    return { ticket: toCounterTicket(after), alreadyApplied: false };
  }

  /** `POST /counter/tickets/:id/{attended,absent}`. */
  async close(
    user: AuthenticatedUser,
    id: string,
    wanted: CloseStatus,
    ip: string | null,
  ) {
    const where = await this.where(user);
    await this.own(where, id, user.id);
    const done = await this.transaction(async (m) => {
      const before = await m.findOneByOrFail(Ticket, { id });
      const outcome = decideClose(before, wanted, where.today);
      if (outcome === 'already')
        return { ticket: before, alreadyApplied: true, corrected: false };
      if (outcome === 'correct') return this.correct(m, before, wanted, user);
      const closed = await m
        .createQueryBuilder()
        .update(Ticket)
        .set(closeData(wanted, user.id, false, new Date()))
        .where('id = :id', { id })
        .andWhere('status IN (:...open)', { open: OPEN })
        .execute();
      if (!closed.affected) {
        // Otro camino lo cerró en medio: si fue un automático, se corrige.
        const now = await m.findOneByOrFail(Ticket, { id });
        if (decideClose(now, wanted, where.today) === 'correct')
          return this.correct(m, now, wanted, user);
        return { ticket: now, alreadyApplied: true, corrected: false };
      }
      return {
        ticket: await m.findOneByOrFail(Ticket, { id }),
        alreadyApplied: false,
        corrected: false,
      };
    });

    if (!done.alreadyApplied) {
      const { ticket } = done;
      if (!done.corrected && ticket.officeId)
        this.realtime.publish(where.businessId, {
          type: 'office.freed',
          officeId: ticket.officeId,
          seat: seatOf(ticket.officeId, null),
        });
      await this.record(
        wanted === TicketStatus.ATTENDED
          ? EVENTS.TURNO_ATENDIDO
          : EVENTS.TURNO_AUSENTE,
        user,
        ip,
        ticket,
        {
          ticketId: ticket.id,
          ...(done.corrected ? { corrigeCierreAutomatico: true } : {}),
        },
      );
    }
    return {
      ticket: toCounterTicket(done.ticket),
      alreadyApplied: done.alreadyApplied,
    };
  }

  // --- Piezas ---

  /** SPEC-42, regla 5: la misma persona ya está hoy en la fila de ese servicio. */
  private async requireNotWaiting(
    m: EntityManager,
    where: Where,
    service: Service,
    fullName: string,
  ) {
    const there = await m.find(Ticket, {
      where: {
        businessId: where.businessId,
        serviceId: service.id,
        professionalId: IsNull(),
        date: where.today,
        // Esperando, llamada o en atención, como en admisiones.
        status: In(IN_ROOM),
      },
    });
    const key = personKey(fullName);
    const same = there.find((t) => personKey(t.patientName ?? '') === key);
    if (!same) return;
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: 'already_waiting',
      message: `${same.patientName} ya está en la fila de ${service.name}. ¿Registrarla otra vez?`,
      ticket: toCounterTicket(same),
    });
  }

  private async correct(
    m: EntityManager,
    before: Ticket,
    wanted: CloseStatus,
    user: AuthenticatedUser,
  ) {
    const fixed = await m.update(
      Ticket,
      { id: before.id, status: TicketStatus.ATTENDED, autoClosed: true },
      correctionData(wanted, user.id),
    );
    return {
      ticket: await m.findOneByOrFail(Ticket, { id: before.id }),
      alreadyApplied: !fixed.affected,
      corrected: Boolean(fixed.affected),
    };
  }

  private async where(user: AuthenticatedUser): Promise<Where> {
    const businessId = requireBusiness(user);
    const { timeZone } = await this.businessOf(businessId);
    return { businessId, today: todayIn(timeZone) };
  }

  private businessOf(businessId: string) {
    return this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
  }

  private async serviceOf(businessId: string, id: string): Promise<Service> {
    const service = await this.manager.findOneBy(Service, { id, businessId });
    if (!service) throw new NotFoundException(SERVICE_NOT_FOUND);
    return service;
  }

  private async officeOf(businessId: string, id: string): Promise<Office> {
    const office = await this.manager.findOneBy(Office, { id, businessId });
    if (!office) throw new NotFoundException(OFFICE_NOT_FOUND);
    return office;
  }

  /** Servicio de ventanilla y ventanilla compatible, los dos en uso (regla 4). */
  private async pair(where: Where, serviceId: string, officeId: string) {
    const [service, office] = await Promise.all([
      this.serviceOf(where.businessId, serviceId),
      this.officeOf(where.businessId, officeId),
    ]);
    requireShared(service);
    requireCompatibleCounter(service, office);
    return { service, office };
  }

  /** Un turno de ventanilla de este negocio que llamó ESTA cuenta (regla 7). */
  private async own(where: Where, id: string, userId: string) {
    const ticket = await this.ticketRepository.findOne({
      where: { id, businessId: where.businessId },
      relations: { service: true },
    });
    if (!ticket) throw new NotFoundException(TICKET_NOT_FOUND);
    requireOwnCounterTicket(ticket, ticket.service?.queueMode, userId);
    return ticket;
  }

  /** Su turno abierto de hoy en esa ventanilla (el último llamado). */
  private openOf(
    m: EntityManager,
    where: Where,
    officeId: string,
    userId: string,
  ) {
    return m.findOne(Ticket, {
      where: {
        businessId: where.businessId,
        date: where.today,
        officeId,
        calledBy: userId,
        professionalId: IsNull(),
        status: In(OPEN),
      },
      order: { calledAt: { direction: 'DESC', nulls: 'LAST' } },
    });
  }

  /** Regla 5: nadie más tiene hoy un paciente abierto en esa ventanilla. */
  private async requireFree(
    m: EntityManager,
    where: Where,
    office: Office,
    userId: string,
  ) {
    const open = await m.find(Ticket, {
      where: {
        businessId: where.businessId,
        date: where.today,
        officeId: office.id,
        status: In(OPEN),
        calledAt: Not(IsNull()),
      },
    });
    const foreign = open.find((t) => isForeign(t, userId));
    if (!foreign) return;
    const who = foreign.professionalId
      ? (await m.findOneBy(Professional, { id: foreign.professionalId }))?.name
      : foreign.calledBy
        ? (await m.findOneBy(User, { id: foreign.calledBy }))?.fullName
        : null;
    throw new ConflictException(
      occupiedMessage(office.name, who ?? null, patientRef(foreign)),
    );
  }

  private async waitingCounts(where: Where, services: Service[]) {
    if (services.length === 0) return new Map<string, number>();
    const rows = await this.manager
      .createQueryBuilder(Ticket, 't')
      .select('t.serviceId', 'serviceId')
      .addSelect('COUNT(*)::int', 'count')
      .where('t.businessId = :businessId', { businessId: where.businessId })
      .andWhere('t.date = :date', { date: where.today })
      .andWhere('t.status = :waiting', { waiting: TicketStatus.WAITING })
      .andWhere('t.professionalId IS NULL')
      .andWhere('t.serviceId IN (:...ids)', { ids: services.map((s) => s.id) })
      .groupBy('t.serviceId')
      .getRawMany<{ serviceId: string; count: number }>();
    return new Map(rows.map((r) => [r.serviceId, Number(r.count)]));
  }

  private async lock(m: EntityManager, key: string) {
    await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
  }

  private async transaction<T>(
    work: (m: EntityManager) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.manager.transaction(work);
    } catch (error) {
      const code = (
        error as QueryFailedError & { driverError?: { code?: string } }
      ).driverError?.code;
      if (error instanceof QueryFailedError && code && TRANSIENT.has(code))
        throw new ServiceUnavailableException(
          'El sistema está ocupado. Vuelve a intentarlo.',
        );
      throw error;
    }
  }

  // --- Avisos y rastro: después de confirmar, nunca tumban la acción ---

  /** `ticket.called` con la casilla de la ventanilla (sin médico: regla D3). */
  private announce(businessId: string, ticket: Ticket, repeated: boolean) {
    return this.realtime.publishSafely(businessId, async () => {
      if (!ticket.officeId) return [];
      const found = await this.board.slotOf(businessId, ticket.officeId, null);
      const slot = calledSlot(found?.slot);
      if (slot) {
        const event: RealtimeEvent = {
          type: 'ticket.called',
          repeated,
          slot,
          ...(found?.voice ? { voice: found.voice } : {}),
        };
        return [event];
      }
      // La ventanilla no sale en la cartelera: el aviso, leído aparte.
      const [office, service] = await Promise.all([
        this.manager.findOneBy(Office, { id: ticket.officeId }),
        this.manager.findOneBy(Service, { id: ticket.serviceId }),
      ]);
      if (!office) return [];
      const shown = officeOnScreen(office);
      const base = {
        officeId: office.id,
        officeName: shown.name,
        officeNumber: shown.number,
        seat: seatOf(office.id, null),
        serviceId: ticket.serviceId,
        serviceName: service?.name ?? '',
        professionalId: null,
        professionalName: null,
        ticketId: ticket.id,
        calledAt: (ticket.calledAt ?? new Date()).toISOString(),
        timesCalled: ticket.timesCalled,
      };
      // SPEC-39 (D4): la voz dice el nombre; la ventanilla, por su nombre.
      const voice = await this.board.voiceFor(businessId, {
        ...base,
        placeByName: true,
        namedOnScreen: !!office.screenName,
        patientName: ticket.patientName,
        patientFirstName: ticket.patientFirstName,
      });
      const event: RealtimeEvent = {
        type: 'ticket.called',
        repeated,
        slot: {
          ...base,
          publicName: publicName(ticket.patientName, ticket.patientFirstName),
          place: shown.name,
          patientName: patientNameOf(ticket),
          voiceId: voiceIdOf(base),
        },
        ...(voice ? { voice } : {}),
      };
      return [event];
    });
  }

  private async record(
    type: SecurityEventType,
    user: AuthenticatedUser,
    ip: string | null,
    ticket: Ticket,
    detail: Record<string, unknown>,
  ) {
    try {
      await this.securityEvents.record({
        ...signatureOf(user, ip),
        type,
        success: true,
        identifier: ticket.id,
        detail,
      });
    } catch {
      // La acción ya quedó hecha: el apunte no la tumba.
    }
  }
}
