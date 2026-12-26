import {
  patientRefStart,
  ticketIdentity,
} from '../tickets/helpers/ticket-order';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not, QueryFailedError } from 'typeorm';
import { todayIn } from '../appointments/helpers/local-time';
import { UserAdmissionRoom } from '../auth/entities/user-admission-room.entity';
import { User } from '../auth/entities/user.entity';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  ADMISSION_REGISTER_SECTION,
  canAccessSection,
  SECTION_ADMISSIONS_FREE_ORDER,
} from '../auth/interfaces/sections';
import { UserRole } from '../auth/interfaces/user-role';
import { BoardService } from '../board/board.service';
import { calledSlot } from '../board/helpers/board-photo';
import { Business } from '../businesses/entities/business.entity';
import { Office } from '../offices/entities/office.entity';
import {
  type RealtimeEvent,
  seatOf,
} from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { Room } from '../rooms/entities/room.entity';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Service } from '../services/entities/service.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import {
  closeData,
  type CloseStatus,
  correctionData,
  decideClose,
  decideRepeat,
  OPEN,
} from '../tickets/helpers/calls';
import { ticketOrder } from '../tickets/helpers/queue';
import { IN_ROOM, TicketStatus } from '../tickets/interfaces/ticket-status';
import { TicketsService } from '../tickets/tickets.service';
import { DesksService } from './desks.service';
import type { DirectReferralDto, ReferDto } from './dto/referral.dto';
import type {
  AdmissionCallDto,
  EditAdmissionDto,
  RegisterAdmissionDto,
} from './dto/admission.dto';
import {
  ADMISSION_NOT_FOUND,
  ALREADY_CALLED,
  CHOOSE_ADMISSION,
  CHOOSE_DESK,
  DESK_INACTIVE,
  DESK_JUST_CHANGED,
  DESK_OF_ANOTHER_ROOM,
  deskBusyBy,
  deskOfOther,
  deskPositions,
  FOR_ANOTHER_DESK,
  FREE_ORDER_ONLY,
  impliedRoom,
  MINE_LIMIT,
  personNames,
  NO_ROOM_WITH_DESKS,
  NOBODY_WAITING,
  NOT_YOUR_ADMISSION,
  NOT_YOUR_CALL,
  NOT_YOUR_REGISTRATION,
  OTHER_ROOM,
  personKey,
  ROOM_NOT_FOUND,
  ROOM_WITHOUT_DESKS,
  splitName,
  suggestedRoom,
  waitingMinutes,
  yourDeskIs,
} from './helpers/admission-rules';
import { functionsByDesk } from './helpers/desk-functions';
import { NEEDS_REGISTER, requireReferable } from './helpers/referral-rules';
import { type Day, type Referral, ReferralsService } from './referrals.service';

/** Choques pasajeros de PostgreSQL: serialización, deadlock, candado ocupado. */
const TRANSIENT = new Set(['40001', '40P01', '55P03']);

/** Los últimos atendidos que se ven en la ventanilla (para enviarlos después). */
const RECENT_LIMIT = 10;

type Where = Day;

/** Una persona en admisiones como la ven el portero y la admisionista (SPEC-36). */
export interface AdmissionTicket {
  id: string;
  personName: string | null;
  firstName: string;
  lastName: string;
  name: string;
  status: TicketStatus;
  room: { id: string; name: string; floor: number } | null;
  /** Desde dónde la llamaron. */
  desk: { id: string; name: string; number: number } | null;
  /** SPEC-63: la ventanilla a la que va; null = cualquiera de su sala. */
  assignedDesk: { id: string; name: string; number: number } | null;
  arrivedAt: string;
  waitingMinutes: number;
  position: number | null;
  timesCalled: number;
  calledAt: string | null;
  closedAt: string | null;
  registeredBy: { id: string; name: string; role: UserRole } | null;
  calledBy: { id: string; name: string } | null;
  /** SPEC-41: el consultorio al que se envió, o null. */
  referral: Referral | null;
}

/**
 * ADMISIONES (SPEC-36): el portero (o la admisionista) registra a la persona
 * con nombre y apellido en una sala; la admisionista la llama desde una
 * ventanilla de esa sala, el televisor de la sala dice su nombre y ella la
 * envía a la fila de un médico (SPEC-41). Los llamados siguen las reglas de
 * SPEC-28: candado de la ventanilla y luego el de la fila de la sala. SPEC-63:
 * cada persona va a una ventanilla, y solo esa la llama.
 */
@Injectable()
export class AdmissionsService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly tickets: TicketsService,
    private readonly desks: DesksService,
    private readonly referrals: ReferralsService,
    private readonly board: BoardService,
    private readonly realtime: RealtimeService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  // --- Registrar (portero y admisionista) ---

  /**
   * `GET /admissions/rooms`: las admisiones (salas con al menos una ventanilla
   * activa) a las que esta cuenta puede mandar, y cuál tiene menos espera.
   */
  async rooms(user: AuthenticatedUser) {
    return this.modules(user, await this.where(user));
  }

  private async modules(user: AuthenticatedUser, where: Where) {
    const byRoom = await this.desks.byRoom(where.businessId);
    const allowed = await this.admissionsOf(user);
    const ids = [...byRoom]
      .filter(([id]) => !allowed || allowed.has(id))
      .filter(([, r]) => r.desks.some((d) => d.isActive))
      .map(([id]) => id);
    if (ids.length === 0) return [];
    const rooms = await this.manager.find(Room, {
      where: { businessId: where.businessId, id: In(ids) },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
    const modules = rooms.map((r) => ({
      id: r.id,
      name: r.name,
      floor: r.floor,
      waiting: byRoom.get(r.id)?.waiting ?? 0,
      desksActive:
        byRoom.get(r.id)?.desks.filter((d) => d.isActive).length ?? 0,
      desksInUse: byRoom.get(r.id)?.desksInUse ?? 0,
      mine: r.id === user.roomId,
      // SPEC-63: a cuál va la persona, y lo que hace cada una.
      desks: (byRoom.get(r.id)?.desks ?? [])
        .filter((d) => d.isActive)
        .map((d) => ({
          id: d.id,
          name: d.name,
          number: d.number,
          functions: d.functions,
          waiting: d.waiting,
          inUse: d.inUse,
          assignedTo: d.assignedTo,
        })),
    }));
    const suggested = suggestedRoom(modules, user.roomId);
    return modules.map((r) => ({ ...r, suggested: r.id === suggested }));
  }

  /** `POST /admissions/tickets`. */
  async register(
    user: AuthenticatedUser,
    dto: RegisterAdmissionDto,
    ip: string | null,
  ) {
    const where = await this.where(user);
    const { firstName, lastName } = cleanNames(dto.firstName, dto.lastName);
    const fullName = `${firstName} ${lastName}`;
    const { room, service, deskId } = await this.deskToRegister(
      where,
      dto,
      user,
    );

    const ticket = await this.transaction(async (m) => {
      await this.lock(m, `admissions:room:${room.id}`);
      await this.requireDeskThere(m, deskId, room.id);
      if (!dto.confirmDuplicate)
        await this.requireNotWaiting(m, where, room.id, fullName);
      return this.tickets.createWalkIn(m, {
        businessId: where.businessId,
        date: where.today,
        service,
        person: {
          patientName: fullName,
          patientFirstName: firstName,
          roomId: room.id,
          deskId,
          registeredBy: user.id,
        },
      });
    });

    await this.record(EVENTS.ADMISION_REGISTRADA, user, ip, ticket, {
      ticketId: ticket.id,
      salaId: room.id,
      ventanillaId: deskId,
      ...(dto.confirmDuplicate ? { repetidoConfirmado: true } : {}),
    });
    this.changed(where.businessId, [room.id], service.id);
    const [presented] = await this.present([ticket], where);
    return { ticket: presented, ahead: (presented.position ?? 1) - 1 };
  }

  /** `GET /admissions/tickets/mine`: los que registré hoy. */
  async mine(user: AuthenticatedUser) {
    const where = await this.where(user);
    const service = await this.desks.admissionsService(where.businessId);
    if (!service) return [];
    const mine = await this.manager.find(Ticket, {
      where: {
        businessId: where.businessId,
        date: where.today,
        serviceId: service.id,
        registeredBy: user.id,
      },
      order: { createdAt: 'DESC' },
      take: MINE_LIMIT,
    });
    return this.present(mine, where);
  }

  /** `PATCH /admissions/tickets/:id`: nombre, ventanilla y/o sala, mientras espera (regla 11). */
  async edit(
    user: AuthenticatedUser,
    id: string,
    dto: EditAdmissionDto,
    ip: string | null,
  ) {
    const where = await this.where(user);
    const before = await this.editable(where, id, user);
    const current = splitName(before.patientName, before.patientFirstName);
    const { firstName, lastName } = cleanNames(
      dto.firstName ?? current.firstName,
      dto.lastName ?? current.lastName,
    );
    const rooms = new Set([before.roomId!]);
    let roomId = before.roomId!;
    let deskId = before.deskId;
    const moves =
      (dto.deskId !== undefined && dto.deskId !== before.deskId) ||
      (dto.roomId !== undefined && dto.roomId !== before.roomId);
    if (moves) {
      const to = await this.deskToRegister(where, dto, user);
      roomId = to.room.id;
      deskId = to.deskId;
      rooms.add(roomId);
    }
    const ticket = await this.transaction(async (m) => {
      // Las dos filas, en orden fijo (sin abrazos).
      for (const r of [...rooms].sort())
        await this.lock(m, `admissions:room:${r}`);
      if (moves) await this.requireDeskThere(m, deskId!, roomId);
      const changed = await m
        .createQueryBuilder()
        .update(Ticket)
        // Cambiar de sala o de ventanilla conserva `arrivedAt`: su lugar.
        .set({
          patientName: `${firstName} ${lastName}`,
          patientFirstName: firstName,
          roomId,
          ...(moves ? { deskId } : {}),
        })
        .where('id = :id', { id })
        .andWhere('status = :waiting', { waiting: TicketStatus.WAITING })
        .execute();
      if (!changed.affected) throw new ConflictException(ALREADY_CALLED);
      return m.findOneByOrFail(Ticket, { id });
    });
    await this.record(EVENTS.ADMISION_EDITADA, user, ip, ticket, {
      ticketId: ticket.id,
      ...(rooms.size > 1
        ? { salaAntes: before.roomId, salaAhora: roomId }
        : {}),
      ...(moves
        ? { ventanillaAntes: before.deskId, ventanillaAhora: deskId }
        : {}),
      ...(before.patientName !== ticket.patientName
        ? { nombreCambiado: true }
        : {}),
    });
    this.changed(where.businessId, [...rooms], ticket.serviceId);
    return { ticket: (await this.present([ticket], where))[0] };
  }

  /** `POST /admissions/tickets/:id/cancel`. */
  async cancel(user: AuthenticatedUser, id: string, ip: string | null) {
    const where = await this.where(user);
    const before = await this.editable(where, id, user);
    const done = await this.manager
      .createQueryBuilder()
      .update(Ticket)
      .set({
        status: TicketStatus.CANCELLED,
        closedAt: new Date(),
        closedBy: user.id,
      })
      .where('id = :id', { id })
      .andWhere('status = :waiting', { waiting: TicketStatus.WAITING })
      .execute();
    if (!done.affected) throw new ConflictException(ALREADY_CALLED);
    const ticket = await this.manager.findOneByOrFail(Ticket, { id });
    await this.record(EVENTS.ADMISION_ANULADA, user, ip, ticket, {
      ticketId: ticket.id,
      salaId: before.roomId,
    });
    this.changed(where.businessId, [before.roomId!], ticket.serviceId);
    return { ticket: (await this.present([ticket], where))[0] };
  }

  // --- Llamar (admisionista) ---

  /**
   * `GET /admissions/options`: salas con las ventanillas activas que esta
   * cuenta puede usar. SPEC-44: solo la suya, si tiene; si no, las que no son
   * de nadie. El administrador, todas.
   */
  async options(user: AuthenticatedUser) {
    const where = await this.where(user);
    const byRoom = await this.desks.byRoom(where.businessId);
    const isAdmin = user.role === UserRole.ADMIN;
    const own = isAdmin
      ? null
      : await this.desks.deskAssignedTo(where.businessId, user.id);
    const usable = (roomId: string) =>
      (byRoom.get(roomId)?.desks ?? []).filter(
        (d) => d.isActive && (own ? d.id === own.id : isAdmin || !d.assignedTo),
      );
    const ids = [...byRoom.keys()]
      .filter((id) => own || !user.roomId || id === user.roomId)
      .filter((id) => usable(id).length > 0);
    if (ids.length === 0) return [];
    const rooms = await this.manager.find(Room, {
      where: { businessId: where.businessId, id: In(ids) },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
    return rooms.map((r) => {
      const entry = byRoom.get(r.id)!;
      return {
        id: r.id,
        name: r.name,
        floor: r.floor,
        waiting: entry.waiting,
        mine: r.id === user.roomId,
        desks: usable(r.id).map((d) => ({
          id: d.id,
          name: d.name,
          number: d.number,
          busyBy: d.busyBy,
          openBy: this.desks.openBy(d.id, user.id),
          mine: d.busyBy?.userId === user.id,
          assignedTo: d.assignedTo,
          assigned: d.assignedTo?.userId === user.id,
          functions: d.functions,
          waiting: d.waiting,
        })),
      };
    });
  }

  /** `GET /admissions/desk?officeId=`: la ventanilla, su fila y su persona abierta. */
  async desk(user: AuthenticatedUser, officeId: string) {
    const where = await this.where(user);
    const desk = await this.usableDesk(where, officeId, user);
    this.desks.noteSeen(desk.id, user);
    const room = await this.manager.findOneByOrFail(Room, {
      id: desk.roomId!,
    });
    const attended = {
      businessId: where.businessId,
      date: where.today,
      officeId: desk.id,
      calledBy: user.id,
      status: TicketStatus.ATTENDED,
    };
    const [queue, open, attendedToday, recent, functions] = await Promise.all([
      this.queueOf(this.manager, where, desk),
      this.openOf(this.manager, where, desk.id, user.id),
      this.manager.count(Ticket, { where: attended }),
      this.manager.find(Ticket, {
        where: attended,
        order: { closedAt: { direction: 'DESC', nulls: 'LAST' } },
        take: RECENT_LIMIT,
      }),
      functionsByDesk(this.manager, where.businessId),
    ]);
    const presented = await this.present(
      [...(open ? [open] : []), ...queue],
      where,
    );
    return {
      room: { id: room.id, name: room.name, floor: room.floor },
      desk: {
        id: desk.id,
        name: desk.name,
        number: desk.number ?? 0,
        assigned: desk.assignedUserId === user.id,
        functions: functions.get(desk.id) ?? [],
      },
      open: open ? presented[0] : null,
      waiting: open ? presented.slice(1) : presented,
      attendedToday,
      // SPEC-41, regla 15: para enviar a quien se marcó atendida sin enviarla.
      recent: await this.present(recent, where),
      canRegister: canAccessSection(
        user.role,
        user.sections,
        ADMISSION_REGISTER_SECTION,
      ),
      freeOrder: this.freeOrder(user),
    };
  }

  /** `POST /admissions/next`: cierra la suya (atendida) y llama a la primera. */
  next(user: AuthenticatedUser, body: AdmissionCallDto, ip: string | null) {
    return this.call(user, null, body, ip);
  }

  /** `POST /admissions/tickets/:id/call`: llama a esa persona (D8). */
  callOne(
    user: AuthenticatedUser,
    id: string,
    body: AdmissionCallDto,
    ip: string | null,
  ) {
    return this.call(user, id, body, ip);
  }

  /** `POST /admissions/tickets/:id/repeat`. */
  async repeat(
    user: AuthenticatedUser,
    id: string,
    seen: number | undefined,
    ip: string | null,
  ) {
    const where = await this.where(user);
    const ticket = await this.own(where, id, user);
    if (decideRepeat(ticket, seen, where.today) === 'already')
      return {
        ticket: (await this.present([ticket], where))[0],
        alreadyApplied: true,
      };

    const update = this.manager
      .createQueryBuilder()
      .update(Ticket)
      .set({ timesCalled: () => '"timesCalled" + 1', calledAt: new Date() })
      .where('id = :id', { id })
      .andWhere('status IN (:...open)', { open: OPEN });
    if (seen !== undefined) update.andWhere('"timesCalled" = :seen', { seen });
    const result = await update.execute();
    const after = await this.manager.findOneByOrFail(Ticket, { id });
    if (!result.affected) {
      decideRepeat(after, seen, where.today);
      return {
        ticket: (await this.present([after], where))[0],
        alreadyApplied: true,
      };
    }
    await this.record(EVENTS.TURNO_REPETIDO, user, ip, after, {
      ticketId: after.id,
      vecesLlamado: after.timesCalled,
    });
    await this.announce(where.businessId, after, true);
    return {
      ticket: (await this.present([after], where))[0],
      alreadyApplied: false,
    };
  }

  /** `POST /admissions/tickets/:id/{attended,absent}`. */
  async close(
    user: AuthenticatedUser,
    id: string,
    wanted: CloseStatus,
    ip: string | null,
  ) {
    const where = await this.where(user);
    await this.own(where, id, user);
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
      if (ticket.roomId)
        this.realtime.publish(where.businessId, {
          type: 'admissions.changed',
          roomIds: [ticket.roomId],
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
      ticket: (await this.present([done.ticket], where))[0],
      alreadyApplied: done.alreadyApplied,
    };
  }

  // --- Enviar al consultorio (SPEC-41) ---

  /** `GET /admissions/destinations`. */
  async destinations(user: AuthenticatedUser) {
    return this.referrals.destinations(user, await this.where(user));
  }

  /** `POST /admissions/tickets/:id/refer` (reglas 12 a 15). */
  async refer(
    user: AuthenticatedUser,
    id: string,
    dto: ReferDto,
    ip: string | null,
  ) {
    const where = await this.where(user);
    requireReferable(await this.admissionTicket(where, id), where.today);
    await this.own(where, id, user);
    const target = await this.referrals.target(user, where, dto);

    const done = await this.transaction(async (m) => {
      const before = await m.findOneOrFail(Ticket, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      requireReferable(before, where.today);
      const sent = await this.referrals.send(m, {
        day: where,
        from: before,
        target,
        userId: user.id,
        confirmDuplicate: dto.confirmDuplicate,
        withAppointment: dto.withAppointment,
      });
      const wasOpen = OPEN.includes(before.status);
      if (wasOpen)
        await m.update(
          Ticket,
          { id },
          closeData(TicketStatus.ATTENDED, user.id, false, new Date()),
        );
      else if (before.autoClosed)
        await m.update(
          Ticket,
          { id },
          correctionData(TicketStatus.ATTENDED, user.id),
        );
      const from = await m.findOneByOrFail(Ticket, { id });
      return { ...sent, wasOpen, from };
    });

    const { from } = done;
    if (done.wasOpen && from.officeId)
      this.realtime.publish(where.businessId, {
        type: 'office.freed',
        officeId: from.officeId,
        seat: seatOf(from.officeId, null),
      });
    if (!done.already) {
      this.sent(where.businessId, from.roomId!, done.ticket, done.moved);
      await this.recordSent(user, ip, from, done.ticket, target.office.id, {
        ...(done.moved ? { cambioDeDestino: true } : {}),
      });
    }
    const [ticket] = await this.present([from], where);
    return { ticket, referral: ticket.referral, alreadyApplied: done.already };
  }

  /**
   * `POST /admissions/direct` (regla 16): sin portero y con la persona ya
   * enfrente, la registra como atendida en esa ventanilla y la envía. No se
   * llama por el televisor ni se toca a quien espera.
   */
  async direct(
    user: AuthenticatedUser,
    dto: DirectReferralDto,
    ip: string | null,
  ) {
    if (!canAccessSection(user.role, user.sections, ADMISSION_REGISTER_SECTION))
      throw new ForbiddenException(NEEDS_REGISTER);
    const where = await this.where(user);
    const { firstName, lastName } = cleanNames(dto.firstName, dto.lastName);
    const desk = await this.usableDesk(where, dto.deskId, user);
    const roomId = desk.roomId!;
    const target = await this.referrals.target(user, where, dto);

    const done = await this.transaction(async (m) => {
      await this.lock(m, `tickets:counter:${desk.id}`);
      await this.lock(m, `admissions:room:${roomId}`);
      await this.requireFree(m, where, desk, user.id);
      const fullName = `${firstName} ${lastName}`;
      if (!dto.confirmDuplicate)
        await this.requireNotWaiting(m, where, roomId, fullName);
      const from = await this.tickets.createWalkIn(m, {
        businessId: where.businessId,
        date: where.today,
        service: desk.service!,
        person: {
          patientName: fullName,
          patientFirstName: firstName,
          roomId,
          deskId: desk.id,
          registeredBy: user.id,
        },
      });
      // Nunca se llamó: sin hora de llamado (no cuenta como espera).
      Object.assign(from, {
        ...closeData(TicketStatus.ATTENDED, user.id, false, new Date()),
        officeId: desk.id,
        calledBy: user.id,
      });
      await m.save(from);
      const { ticket } = await this.referrals.send(m, {
        day: where,
        from,
        target,
        userId: user.id,
        confirmDuplicate: dto.confirmDuplicate,
        withAppointment: dto.withAppointment,
      });
      return { from, ticket };
    });

    this.sent(where.businessId, roomId, done.ticket, null);
    await this.record(EVENTS.ADMISION_REGISTRADA, user, ip, done.from, {
      ticketId: done.from.id,
      salaId: roomId,
      directo: true,
      ...(dto.confirmDuplicate ? { repetidoConfirmado: true } : {}),
    });
    await this.recordSent(
      user,
      ip,
      done.from,
      done.ticket,
      target.office.id,
      {},
    );
    const [ticket] = await this.present([done.from], where);
    return { ticket, referral: ticket.referral };
  }

  // --- Piezas ---

  /** SPEC-47, regla 2: sin elegir, solo si no hay duda de cuál es. */
  private async impliedRoom(user: AuthenticatedUser, where: Where) {
    const rooms = await this.modules(user, where);
    if (rooms.length === 0) throw new BadRequestException(NO_ROOM_WITH_DESKS);
    const id = impliedRoom(rooms, user.roomId);
    if (!id) throw new BadRequestException(CHOOSE_ADMISSION);
    return id;
  }

  /** SPEC-47, regla 1: las salas a las que puede mandar un portero; null = todas. */
  private async admissionsOf(user: AuthenticatedUser) {
    if (user.role !== UserRole.PORTER) return null;
    const rows = await this.manager.findBy(UserAdmissionRoom, {
      userId: user.id,
    });
    if (rows.length > 0) return new Set(rows.map((r) => r.roomId));
    return user.roomId ? new Set([user.roomId]) : null;
  }

  /** Regla 9 de SPEC-36: ya espera en esa sala. */
  private async requireNotWaiting(
    m: EntityManager,
    where: Where,
    roomId: string,
    fullName: string,
  ) {
    const same = await this.sameInRoom(m, where, roomId, fullName);
    if (!same) return;
    const [ticket] = await this.present([same], where);
    const place = ticket.assignedDesk ?? ticket.room;
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: 'already_waiting',
      message: `${same.patientName} ya está en la fila de ${place?.name ?? 'admisiones'}. ¿Registrarla otra vez?`,
      ticket,
    });
  }

  private async call(
    user: AuthenticatedUser,
    ticketId: string | null,
    body: AdmissionCallDto,
    ip: string | null,
  ) {
    const where = await this.where(user);
    const desk = await this.usableDesk(where, body.officeId, user);
    const roomId = desk.roomId!;
    const serviceId = desk.serviceId!;
    const freeOrder = this.freeOrder(user);

    const done = await this.transaction(async (m) => {
      await this.lock(m, `tickets:counter:${desk.id}`);
      await this.lock(m, `admissions:room:${roomId}`);
      await this.requireFree(m, where, desk, user.id);
      const open = await this.openOf(m, where, desk.id, user.id);
      if (open && open.id !== body.openTicketId)
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: 'stale_screen',
          message: `${patientRefStart(open)} sigue en atención en tu ventanilla. Ciérrala o repítela antes de llamar a otra persona.`,
          openTicket: (await this.present([open], where))[0],
        });

      const queue = await this.queueOf(m, where, desk);
      let candidate = queue[0];
      if (ticketId) {
        const chosen = queue.find((t) => t.id === ticketId);
        if (!chosen) {
          const exists = await m.findOneBy(Ticket, {
            id: ticketId,
            businessId: where.businessId,
            serviceId,
          });
          if (!exists) throw new NotFoundException(ADMISSION_NOT_FOUND);
          if (exists.roomId !== roomId)
            throw new BadRequestException(
              'Esa persona está en la fila de otra sala.',
            );
          if (
            exists.status === TicketStatus.WAITING &&
            exists.deskId &&
            exists.deskId !== desk.id
          )
            throw new BadRequestException(FOR_ANOTHER_DESK);
          throw new ConflictException(ALREADY_CALLED);
        }
        // D8: sin la llave, solo la primera de la fila.
        if (chosen.id !== queue[0]?.id && !freeOrder)
          throw new ForbiddenException(FREE_ORDER_ONLY);
        candidate = chosen;
      }
      if (!candidate) return null;
      const outOfOrder = candidate.id !== queue[0]?.id;
      const now = new Date();
      const claimed = await m
        .createQueryBuilder()
        .update(Ticket)
        .set({
          status: TicketStatus.CALLED,
          officeId: desk.id,
          calledBy: user.id,
          calledAt: now,
          firstCalledAt: now,
          timesCalled: () => '"timesCalled" + 1',
        })
        .where('id = :id', { id: candidate.id })
        .andWhere('status = :waiting', { waiting: TicketStatus.WAITING })
        .execute();
      if (!claimed.affected) return null;
      // Atiende a una a la vez: la anterior de su ventanilla se da por atendida.
      let closed: Ticket | null = null;
      if (open) {
        await this.tickets.closeAutomatically(m, open.id, now, null);
        closed = await m.findOneByOrFail(Ticket, { id: open.id });
      }
      return {
        ticket: await m.findOneByOrFail(Ticket, { id: candidate.id }),
        closed,
        outOfOrder,
      };
    });

    if (!done) throw new NotFoundException(NOBODY_WAITING);
    await this.record(EVENTS.ADMISION_LLAMADA, user, ip, done.ticket, {
      ticketId: done.ticket.id,
      puesto: desk.name,
      salaId: roomId,
      fueraDeOrden: done.outOfOrder,
    });
    await this.announce(where.businessId, done.ticket, false);
    this.changed(where.businessId, [roomId], serviceId);
    const presented = await this.present(
      [done.ticket, ...(done.closed ? [done.closed] : [])],
      where,
    );
    return { ticket: presented[0], closed: done.closed ? presented[1] : null };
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

  private freeOrder(user: AuthenticatedUser) {
    return canAccessSection(
      user.role,
      user.sections,
      SECTION_ADMISSIONS_FREE_ORDER,
    );
  }

  private async where(user: AuthenticatedUser): Promise<Where> {
    const businessId = requireBusiness(user);
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    return { businessId, today: todayIn(timeZone), timeZone };
  }

  /** Regla 8: una sala de este negocio con al menos una ventanilla activa. */
  private async roomToRegister(
    where: Where,
    roomId: string,
    user: AuthenticatedUser,
  ): Promise<{ room: Room; service: Service }> {
    const room = await this.manager.findOneBy(Room, {
      id: roomId,
      businessId: where.businessId,
    });
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    const allowed = await this.admissionsOf(user);
    if (allowed && !allowed.has(room.id))
      throw new ForbiddenException(NOT_YOUR_ADMISSION);
    const service = await this.desks.admissionsService(where.businessId);
    const hasDesk =
      service &&
      service.isActive &&
      (await this.manager.existsBy(Office, {
        businessId: where.businessId,
        serviceId: service.id,
        roomId: room.id,
        isActive: true,
      }));
    if (!service || !hasDesk) throw new BadRequestException(ROOM_WITHOUT_DESKS);
    return { room, service };
  }

  /**
   * SPEC-63, regla 1: la ventanilla a la que va. Sin decir cuál, solo si la
   * sala (la dicha, la de la cuenta o la única) tiene una sola activa.
   */
  private async deskToRegister(
    where: Where,
    to: { deskId?: string; roomId?: string },
    user: AuthenticatedUser,
  ): Promise<{ room: Room; service: Service; deskId: string }> {
    if (to.deskId) {
      const desk = await this.desks.deskOf(where.businessId, to.deskId);
      if (to.roomId && to.roomId !== desk.roomId)
        throw new BadRequestException(DESK_OF_ANOTHER_ROOM);
      const there = await this.roomToRegister(where, desk.roomId!, user);
      if (!desk.isActive) throw new BadRequestException(DESK_INACTIVE);
      return { ...there, deskId: desk.id };
    }
    const there = await this.roomToRegister(
      where,
      to.roomId ?? (await this.impliedRoom(user, where)),
      user,
    );
    const active = await this.manager.find(Office, {
      where: {
        businessId: where.businessId,
        serviceId: there.service.id,
        roomId: there.room.id,
        isActive: true,
      },
      select: { id: true },
      take: 2,
    });
    if (active.length !== 1) throw new BadRequestException(CHOOSE_DESK);
    return { ...there, deskId: active[0].id };
  }

  /** Con el candado de la sala: nadie la movió ni la apagó entretanto. */
  private async requireDeskThere(
    m: EntityManager,
    deskId: string,
    roomId: string,
  ) {
    if (!(await m.existsBy(Office, { id: deskId, roomId, isActive: true })))
      throw new ConflictException(DESK_JUST_CHANGED);
  }

  /** Regla 9: la misma persona ya esperando (o llamada) hoy en esa sala. */
  private async sameInRoom(
    m: EntityManager,
    where: Where,
    roomId: string,
    fullName: string,
  ) {
    const key = personKey(fullName);
    const there = await m.find(Ticket, {
      where: {
        businessId: where.businessId,
        date: where.today,
        roomId,
        // Esperando, llamada o en atención.
        status: In(IN_ROOM),
      },
    });
    return there.find((t) => personKey(t.patientName ?? '') === key) ?? null;
  }

  /** Un turno de admisión de este negocio que esta cuenta puede cambiar (regla 11). */
  private async editable(where: Where, id: string, user: AuthenticatedUser) {
    const ticket = await this.admissionTicket(where, id);
    const own = ticket.registeredBy === user.id;
    if (user.role === UserRole.PORTER && !own)
      throw new ForbiddenException(NOT_YOUR_REGISTRATION);
    if (
      user.role === UserRole.ADMISSIONS &&
      !own &&
      user.roomId &&
      ticket.roomId !== user.roomId
    )
      throw new ForbiddenException(NOT_YOUR_REGISTRATION);
    if (ticket.status !== TicketStatus.WAITING)
      throw new ConflictException(ALREADY_CALLED);
    return ticket;
  }

  /** Un turno de admisión que llamó ESTA cuenta (regla 14). */
  private async own(where: Where, id: string, user: AuthenticatedUser) {
    const ticket = await this.admissionTicket(where, id);
    if (!ticket.officeId || ticket.calledBy !== user.id)
      throw new ForbiddenException(NOT_YOUR_CALL);
    return ticket;
  }

  private async admissionTicket(where: Where, id: string) {
    const ticket = await this.manager.findOne(Ticket, {
      where: { id, businessId: where.businessId, roomId: Not(IsNull()) },
      relations: { service: true },
    });
    if (!ticket || !ticket.service?.isAdmissions)
      throw new NotFoundException(ADMISSION_NOT_FOUND);
    delete ticket.service;
    return ticket;
  }

  /** Una ventanilla activa que esta cuenta puede usar (regla 3). */
  private async usableDesk(
    where: Where,
    officeId: string,
    user: AuthenticatedUser,
  ) {
    const desk = await this.desks.deskOf(where.businessId, officeId);
    if (!desk.isActive || !desk.service?.isActive)
      throw new BadRequestException(DESK_INACTIVE);
    // SPEC-44, regla 7: cada quien en la suya.
    if (user.role !== UserRole.ADMIN && desk.assignedUserId !== user.id) {
      const own = await this.desks.deskAssignedTo(where.businessId, user.id);
      if (own) throw new ForbiddenException(yourDeskIs(own.name));
      if (desk.assignedUserId) {
        const who = await this.manager.findOneBy(User, {
          id: desk.assignedUserId,
        });
        throw new ForbiddenException(deskOfOther(who?.fullName ?? null));
      }
    }
    if (
      user.role !== UserRole.ADMIN &&
      user.roomId &&
      desk.roomId !== user.roomId
    )
      throw new ForbiddenException(OTHER_ROOM);
    return desk;
  }

  /**
   * La fila de una ventanilla (SPEC-63, regla 2), por orden de llegada: quienes
   * van a ella y los de su sala que no tienen ventanilla.
   */
  private async queueOf(m: EntityManager, where: Where, desk: Office) {
    const inRoom = {
      businessId: where.businessId,
      date: where.today,
      serviceId: desk.serviceId!,
      roomId: desk.roomId!,
      status: TicketStatus.WAITING,
    };
    const waiting = await m.find(Ticket, {
      where: [
        { ...inRoom, deskId: desk.id },
        { ...inRoom, deskId: IsNull() },
      ],
    });
    return waiting.sort(ticketOrder);
  }

  /** Su persona abierta de hoy en esa ventanilla (la última llamada). */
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
        status: In(OPEN),
      },
      order: { calledAt: { direction: 'DESC', nulls: 'LAST' } },
    });
  }

  /** Regla 13: nadie más tiene hoy una persona abierta en esa ventanilla. */
  private async requireFree(
    m: EntityManager,
    where: Where,
    desk: Office,
    userId: string,
  ) {
    const foreign = await m.findOne(Ticket, {
      where: {
        businessId: where.businessId,
        date: where.today,
        officeId: desk.id,
        status: In(OPEN),
        calledAt: Not(IsNull()),
        calledBy: Not(userId),
      },
    });
    if (!foreign) return;
    const who = foreign.calledBy
      ? (await m.findOneBy(User, { id: foreign.calledBy }))?.fullName
      : null;
    throw new ConflictException(deskBusyBy(who ?? null));
  }

  /** Las personas con su sala, su ventanilla, su lugar y a dónde se enviaron. */
  private async present(
    tickets: Ticket[],
    where: Where,
  ): Promise<AdmissionTicket[]> {
    if (tickets.length === 0) return [];
    const roomIds = [
      ...new Set(tickets.flatMap((t) => (t.roomId ? [t.roomId] : []))),
    ];
    const officeIds = [
      ...new Set(
        tickets
          .flatMap((t) => [t.officeId, t.deskId])
          .filter((id): id is string => !!id),
      ),
    ];
    const userIds = [
      ...new Set(
        tickets
          .flatMap((t) => [t.registeredBy, t.calledBy])
          .filter((u): u is string => !!u),
      ),
    ];
    const anyWaiting = tickets.some((t) => t.status === TicketStatus.WAITING);
    const [rooms, offices, users, waiting, referrals] = await Promise.all([
      roomIds.length
        ? this.manager.find(Room, { where: { id: In(roomIds) } })
        : ([] as Room[]),
      officeIds.length
        ? this.manager.find(Office, { where: { id: In(officeIds) } })
        : ([] as Office[]),
      userIds.length
        ? this.manager.find(User, {
            where: { id: In(userIds) },
            select: { id: true, fullName: true, role: true },
          })
        : ([] as User[]),
      anyWaiting && roomIds.length
        ? this.manager.find(Ticket, {
            where: {
              businessId: where.businessId,
              date: where.today,
              roomId: In(roomIds),
              serviceId: In([...new Set(tickets.map((t) => t.serviceId))]),
              status: TicketStatus.WAITING,
            },
          })
        : ([] as Ticket[]),
      // Solo se envía a quien ya se atendió.
      this.referrals.of(
        where,
        tickets
          .filter((t) => t.status === TicketStatus.ATTENDED)
          .map((t) => t.id),
      ),
    ]);
    const roomOf = new Map(rooms.map((r) => [r.id, r]));
    const officeOf = new Map(offices.map((o) => [o.id, o]));
    const userOf = new Map(users.map((u) => [u.id, u]));
    const positions = deskPositions(waiting.sort(ticketOrder));
    const deskRef = (id: string | null) => {
      const office = id ? officeOf.get(id) : undefined;
      return office
        ? { id: office.id, name: office.name, number: office.number ?? 0 }
        : null;
    };
    const now = new Date();

    return tickets.map((t) => {
      const { firstName, lastName } = splitName(
        t.patientName,
        t.patientFirstName,
      );
      const room = t.roomId ? roomOf.get(t.roomId) : undefined;
      const registrar = t.registeredBy ? userOf.get(t.registeredBy) : undefined;
      const caller = t.calledBy ? userOf.get(t.calledBy) : undefined;
      return {
        id: t.id,
        ...ticketIdentity(t),
        firstName,
        lastName,
        name: t.patientName ?? '',
        status: t.status,
        room: room ? { id: room.id, name: room.name, floor: room.floor } : null,
        desk: deskRef(t.officeId),
        assignedDesk: deskRef(t.deskId),
        arrivedAt: t.arrivedAt.toISOString(),
        waitingMinutes: waitingMinutes(
          t.arrivedAt,
          t.firstCalledAt ?? t.closedAt ?? now,
        ),
        position:
          t.status === TicketStatus.WAITING
            ? (positions.get(t.id) ?? null)
            : null,
        timesCalled: t.timesCalled,
        calledAt: t.calledAt?.toISOString() ?? null,
        closedAt: t.closedAt?.toISOString() ?? null,
        registeredBy: registrar
          ? { id: registrar.id, name: registrar.fullName, role: registrar.role }
          : null,
        calledBy: caller ? { id: caller.id, name: caller.fullName } : null,
        referral: referrals.get(t.id) ?? null,
      };
    });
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

  /** La fila cambió: el personal de esas salas y la cartelera se repintan. */
  private changed(businessId: string, roomIds: string[], serviceId: string) {
    this.realtime.publish(
      businessId,
      { type: 'admissions.changed', roomIds },
      { type: 'queue.changed', serviceId, professionalId: null },
      { type: 'board.changed' },
    );
  }

  /** SPEC-41: entró a la fila de un médico (y salió de la del anterior). */
  private sent(
    businessId: string,
    roomId: string,
    ticket: Ticket,
    moved: Ticket | null,
  ) {
    const queue = (t: Ticket): RealtimeEvent => ({
      type: 'queue.changed',
      serviceId: t.serviceId,
      professionalId: t.professionalId,
    });
    this.realtime.publish(
      businessId,
      { type: 'admissions.changed', roomIds: [roomId] },
      queue(ticket),
      ...(moved ? [queue(moved)] : []),
      { type: 'board.changed' },
    );
  }

  private recordSent(
    user: AuthenticatedUser,
    ip: string | null,
    from: Ticket,
    ticket: Ticket,
    officeId: string,
    extra: Record<string, unknown>,
  ) {
    return this.record(EVENTS.ADMISION_ENVIADA, user, ip, from, {
      ticketId: from.id,
      turnoMedicoId: ticket.id,
      ...(ticket.appointmentId ? { citaId: ticket.appointmentId } : {}),
      medicoId: ticket.professionalId,
      consultorioId: officeId,
      ...extra,
    });
  }

  /** `ticket.called` con la casilla de la ventanilla: nombre y voz siempre (reglas 17–18). */
  private announce(businessId: string, ticket: Ticket, repeated: boolean) {
    return this.realtime.publishSafely(businessId, async () => {
      if (!ticket.officeId) return [];
      const found = await this.board.slotOf(businessId, ticket.officeId, null);
      const slot = calledSlot(found?.slot);
      if (!slot) return [];
      const event: RealtimeEvent = {
        type: 'ticket.called',
        repeated,
        slot,
        ...(found?.voice ? { voice: found.voice } : {}),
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

/** Regla 7: los dos, válidos y con la forma de un nombre propio. */
function cleanNames(firstName: unknown, lastName: unknown) {
  const names = personNames(firstName, lastName);
  if ('problem' in names) throw new BadRequestException(names.problem);
  return names;
}
