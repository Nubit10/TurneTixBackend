import {
  publicName,
  ticketIdentity,
  patientRef,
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
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import { shiftFromTimes } from '../appointments/helpers/booking-shift';
import { todayIn, wallClockOf } from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { BoardService } from '../board/board.service';
import { calledSlot } from '../board/helpers/board-photo';
import { voiceIdOf } from '../settings/helpers/voice';
import { Business } from '../businesses/entities/business.entity';
import type { DoctorSession } from '../doctor-access/doctor-session.service';
import { DoctorSessionService } from '../doctor-access/doctor-session.service';
import { Office } from '../offices/entities/office.entity';
import { Professional } from '../professionals/entities/professional.entity';
import {
  EVENTS,
  SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  type RealtimeEvent,
  seatOf,
} from '../realtime/interfaces/realtime-event';
import { officeOnScreen } from '../offices/helpers/office-number';
import { Service } from '../services/entities/service.entity';
import { SettingsService } from '../settings/settings.service';
import { Ticket } from '../tickets/entities/ticket.entity';
import {
  callConfirmation,
  closeData,
  CloseStatus,
  confirmationMessage,
  correctionData,
  decideClose,
  decideCloseConfirmation,
  decideRecall,
  decideRepeat,
  isEndOfDayClose,
  NOT_IN_YOUR_AGENDA,
  OPEN,
  recallData,
  recallOriginOf,
  RecallWindow,
  skipped,
} from '../tickets/helpers/calls';
import { closingTimeOf, latestTime } from '../tickets/helpers/closing-time';
import { missedAppointment, ticketOrder } from '../tickets/helpers/queue';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import { TICKET_NOT_FOUND, TicketsService } from '../tickets/tickets.service';
import { UnrecordedClosesService } from '../tickets/unrecorded-closes.service';

export const NO_OFFICE =
  'No tienes consultorio asignado, así que todavía no puedes llamar pacientes. Pide en admisiones o en sistemas que te lo asignen.';

const NOT_WAITING = 'Ese paciente ya no está en espera. Actualiza tu pantalla.';

/** Choques pasajeros de PostgreSQL: serialización, deadlock, candado ocupado. */
const TRANSIENT = new Set(['40001', '40P01', '55P03']);

const STATUS_NAME: Record<TicketStatus, string> = {
  [TicketStatus.WAITING]: 'en espera',
  [TicketStatus.CALLED]: 'llamado',
  [TicketStatus.IN_SERVICE]: 'en atención',
  [TicketStatus.ATTENDED]: 'atendido',
  [TicketStatus.ABSENT]: 'ausente',
  [TicketStatus.CANCELLED]: 'cancelado',
};

/** El turno como lo ve el médico (su pantalla tiene sesión: lleva el nombre). */
export function toDoctorTicket(ticket: Ticket, timeZone: string) {
  return {
    id: ticket.id,
    ...ticketIdentity(ticket),
    status: ticket.status,
    patientName: ticket.patientName,
    appointmentId: ticket.appointmentId,
    // SPEC-41: se la envió admisiones sin cita. Con cita es la de su agenda (SPEC-48).
    fromAdmissions:
      ticket.referredFromId !== null && ticket.appointmentId === null,
    appointmentTime: ticket.appointmentAt
      ? wallClockOf(ticket.appointmentAt, timeZone).time
      : null,
    arrivedAt: ticket.arrivedAt.toISOString(),
    late: missedAppointment(ticket),
    timesCalled: ticket.timesCalled,
    firstCalledAt: ticket.firstCalledAt?.toISOString() ?? null,
    calledAt: ticket.calledAt?.toISOString() ?? null,
    servedAt: ticket.servedAt?.toISOString() ?? null,
    closedAt: ticket.closedAt?.toISOString() ?? null,
    autoClosed: ticket.autoClosed,
    closedByEndOfDay: isEndOfDayClose(ticket),
    officeId: ticket.officeId,
  };
}

interface Context {
  timeZone: string;
  today: string;
}

interface Done {
  ticket: Ticket;
  alreadyApplied: boolean;
}

/**
 * Llamar, repetir, volver a llamar y cerrar desde el consultorio (SPEC-15).
 * Todo lo que cambia la fila de un médico va bajo SU candado
 * (`lockProfessional`, el mismo de la llegada): nunca dos a la vez.
 */
@Injectable()
export class TicketCallsService {
  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    private readonly tickets: TicketsService,
    private readonly appointments: AppointmentsService,
    private readonly settings: SettingsService,
    private readonly sessions: DoctorSessionService,
    private readonly securityEvents: SecurityEventsService,
    private readonly unrecordedCloses: UnrecordedClosesService,
    private readonly realtime: RealtimeService,
    private readonly board: BoardService,
  ) {}

  private get manager(): EntityManager {
    return this.ticketRepository.manager;
  }

  async context(doctor: DoctorSession): Promise<Context> {
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: doctor.businessId },
      select: { id: true, timeZone: true },
    });
    return { timeZone, today: todayIn(timeZone) };
  }

  // --- Llamar ---

  /** "Llamar siguiente" (`ticketId` null) o llamar a ESE paciente de la fila. */
  async call(
    doctor: DoctorSession,
    ticketId: string | null,
    body: { openTicketId: string | null; confirmedFor?: string },
  ) {
    await this.sessions.touch(doctor);
    const ctx = await this.context(doctor);
    if (ticketId) await this.mine(doctor, ticketId);
    const office = await this.callingOffice(doctor, ctx.today);

    const done = await this.transaction(async (m) => {
      await this.tickets.lockProfessional(m, doctor.professionalId);
      const open = await this.openOf(m, doctor, ctx.today);
      // Doble toque sobre la fila: ese paciente ya entró.
      if (ticketId && open?.id === ticketId)
        return { ticket: open, alreadyApplied: true, skipped: 0 };
      this.requireExpectedOpen(
        open,
        body.openTicketId,
        ctx.timeZone,
        (patient) =>
          `Ya llamaste a ${patient} y sigue en atención. Cierra o repite ese llamado antes de llamar al siguiente.`,
      );

      const queue = await this.queueOf(m, doctor, ctx.today);
      const candidate = ticketId
        ? queue.find((t) => t.id === ticketId)
        : queue[0];
      if (!candidate) {
        if (ticketId) throw new BadRequestException(NOT_WAITING);
        return null;
      }
      await this.requireConfirmation(
        m,
        doctor,
        candidate,
        queue,
        body.confirmedFor,
        ctx,
      );

      const now = new Date();
      if (!(await this.claim(m, candidate.id, office.id, doctor, now)))
        throw new BadRequestException(NOT_WAITING);
      // Atiende a uno a la vez: SU anterior se da por atendido ("sin confirmar").
      if (open) await this.tickets.closeAutomatically(m, open.id, now, null);
      return {
        ticket: await m.findOneByOrFail(Ticket, { id: candidate.id }),
        alreadyApplied: false,
        skipped: skipped(queue, candidate.id),
      };
    });

    if (!done) throw new NotFoundException('No hay pacientes en espera.');
    if (!done.alreadyApplied) {
      await this.recordCall(doctor, done, office);
      await this.announce(doctor, done.ticket, false);
    }
    return ticketId
      ? this.answer(done, ctx)
      : { ticket: toDoctorTicket(done.ticket, ctx.timeZone) };
  }

  // --- Repetir ---

  async repeat(doctor: DoctorSession, id: string, seen?: number) {
    await this.sessions.touch(doctor);
    const ctx = await this.context(doctor);
    const ticket = await this.mine(doctor, id);
    if (decideRepeat(ticket, seen, ctx.today) === 'already')
      return this.answer({ ticket, alreadyApplied: true }, ctx);
    // No se vuelve a anunciar a quien ya no puede atender.
    await this.callingOffice(doctor, ctx.today);

    const update = this.ticketRepository
      .createQueryBuilder()
      .update(Ticket)
      .set({
        timesCalled: () => '"timesCalled" + 1',
        calledAt: new Date(),
      })
      .where('id = :id', { id })
      .andWhere('status IN (:...open)', { open: OPEN });
    if (seen !== undefined) update.andWhere('"timesCalled" = :seen', { seen });
    const result = await update.execute();
    const after = await this.ticketRepository.findOneByOrFail({ id });
    if (!result.affected) {
      // Otro camino se adelantó: lo cerraron (409) o ya se repitió.
      decideRepeat(after, seen, ctx.today);
      return this.answer({ ticket: after, alreadyApplied: true }, ctx);
    }
    await this.record(EVENTS.TURNO_REPETIDO, doctor, after, {
      ticketId: after.id,
      profesional: doctor.name,
      vecesLlamado: after.timesCalled,
    });
    await this.announce(doctor, after, true);
    return this.answer({ ticket: after, alreadyApplied: false }, ctx);
  }

  // --- Volver a llamar ---

  async recall(
    doctor: DoctorSession,
    id: string,
    body: { openTicketId: string | null },
  ) {
    await this.sessions.touch(doctor);
    const ctx = await this.context(doctor);
    await this.mine(doctor, id);
    const office = await this.callingOffice(doctor, ctx.today);
    const window = await this.recallWindow(doctor, ctx);

    const done = await this.transaction(async (m) => {
      await this.tickets.lockProfessional(m, doctor.professionalId);
      const ticket = await m.findOneByOrFail(Ticket, { id });
      if (decideRecall(ticket, window) === 'already')
        return { ticket, alreadyApplied: true, origin: null };
      const open = await this.openOf(m, doctor, ctx.today);
      this.requireExpectedOpen(
        open,
        body.openTicketId,
        ctx.timeZone,
        (patient) =>
          `Tu pantalla no estaba al día: tienes en atención a ${patient}. Revisa ese llamado antes de volver a llamar a otro paciente.`,
      );
      const now = new Date();
      if (open) await this.tickets.closeAutomatically(m, open.id, now, null);
      const reopened = await m.update(
        Ticket,
        { id, status: ticket.status, autoClosed: ticket.autoClosed },
        recallData(ticket, {
          officeId: office.id,
          calledBy: doctor.professionalId,
          at: now,
        }),
      );
      if (!reopened.affected) {
        const real = await m.findOneByOrFail(Ticket, { id });
        throw new ConflictException(
          `El estado de ${patientRef(real)} cambió mientras llamabas (ahora está ${STATUS_NAME[real.status]}). Revisa tu pantalla.`,
        );
      }
      // El cierre ya no vale: su cita deja de estar atendida.
      await this.appointmentBack(m, ticket.appointmentId);
      return {
        ticket: await m.findOneByOrFail(Ticket, { id }),
        alreadyApplied: false,
        origin: recallOriginOf(ticket),
      };
    });

    if (!done.alreadyApplied)
      await this.record(EVENTS.TURNO_RECUPERADO, doctor, done.ticket, {
        ticketId: done.ticket.id,
        profesional: doctor.name,
        consultorio: office.name,
        vecesLlamado: done.ticket.timesCalled,
        estadoAnterior: done.origin,
      });
    if (!done.alreadyApplied) await this.announce(doctor, done.ticket, false);
    return this.answer(done, ctx);
  }

  /**
   * Hasta cuándo se puede volver a llamar hoy: la hora del cierre automático
   * de ese médico, con la jornada de SUS citas vivas de hoy (regla 20).
   */
  async recallWindow(
    doctor: DoctorSession,
    ctx: Context,
  ): Promise<RecallWindow> {
    const [settings, professional, appointments] = await Promise.all([
      this.settings.ofBusiness(doctor.businessId),
      this.manager.findOneBy(Professional, { id: doctor.professionalId }),
      this.manager.find(Appointment, {
        where: {
          businessId: doctor.businessId,
          professionalId: doctor.professionalId,
          date: ctx.today,
          status: Not(AppointmentStatus.CANCELLED),
        },
        select: { id: true, startsAt: true },
      }),
    ]);
    const times = appointments.map(
      (a) => wallClockOf(a.startsAt, ctx.timeZone).time,
    );
    const closing = closingTimeOf(
      ctx.today,
      {
        shiftOfDay: shiftFromTimes(times, settings),
        usualShift: professional?.shift ?? null,
        lastAppointment: latestTime(times),
      },
      settings,
      ctx.timeZone,
    );
    return {
      today: ctx.today,
      now: wallClockOf(new Date(), ctx.timeZone).time,
      closing: wallClockOf(closing.at, ctx.timeZone).time,
    };
  }

  // --- Cerrar ---

  async close(doctor: DoctorSession, id: string, wanted: CloseStatus) {
    await this.sessions.touch(doctor);
    const ctx = await this.context(doctor);
    await this.mine(doctor, id);
    const done = await this.transaction(async (m) => {
      await this.tickets.lockProfessional(m, doctor.professionalId);
      const before = await m.findOneByOrFail(Ticket, { id });
      const outcome = decideClose(before, wanted, ctx.today);
      if (outcome === 'already')
        return { ticket: before, alreadyApplied: true, corrected: false };
      const recheck = (t: Ticket) => decideClose(t, wanted, ctx.today);
      if (outcome === 'correct')
        return this.correct(m, before, wanted, doctor, recheck);

      const closed = await m
        .createQueryBuilder()
        .update(Ticket)
        .set(closeData(wanted, doctor.professionalId, false, new Date()))
        .where('id = :id', { id })
        .andWhere('status IN (:...open)', { open: OPEN })
        .execute();
      if (!closed.affected) {
        // Otro camino lo cerró en medio: si fue un automático, se corrige.
        const now = await m.findOneByOrFail(Ticket, { id });
        if (recheck(now) === 'correct')
          return this.correct(m, now, wanted, doctor, recheck);
        return { ticket: now, alreadyApplied: true, corrected: false };
      }
      if (wanted === TicketStatus.ATTENDED)
        await this.appointmentAttended(m, before.appointmentId);
      return {
        ticket: await m.findOneByOrFail(Ticket, { id }),
        alreadyApplied: false,
        corrected: false,
      };
    });
    await this.recordClose(doctor, wanted, done);
    return this.answer(done, ctx);
  }

  /** "Sí vino" / "No vino" sobre un "sin confirmar". */
  async confirmClose(doctor: DoctorSession, id: string, wanted: CloseStatus) {
    await this.sessions.touch(doctor);
    const ctx = await this.context(doctor);
    await this.mine(doctor, id);
    const done = await this.transaction(async (m) => {
      await this.tickets.lockProfessional(m, doctor.professionalId);
      const before = await m.findOneByOrFail(Ticket, { id });
      const recheck = (t: Ticket) =>
        decideCloseConfirmation(t, wanted, ctx.today);
      if (recheck(before) === 'already')
        return { ticket: before, alreadyApplied: true, corrected: false };
      return this.correct(m, before, wanted, doctor, recheck);
    });
    await this.recordClose(doctor, wanted, done);
    return this.answer(done, ctx);
  }

  /**
   * Corrige un cierre automático con lo que dijo el médico. Condicionado a que
   * siga siendo ese automático: si cambió en medio, se relee y se decide.
   */
  private async correct(
    m: EntityManager,
    before: Ticket,
    wanted: CloseStatus,
    doctor: DoctorSession,
    recheck: (t: Ticket) => unknown,
  ) {
    const fixed = await m.update(
      Ticket,
      { id: before.id, status: TicketStatus.ATTENDED, autoClosed: true },
      correctionData(wanted, doctor.professionalId),
    );
    if (!fixed.affected) {
      const now = await m.findOneByOrFail(Ticket, { id: before.id });
      recheck(now);
      return { ticket: now, alreadyApplied: true, corrected: false };
    }
    if (wanted === TicketStatus.ABSENT)
      await this.appointmentBack(m, before.appointmentId);
    return {
      ticket: await m.findOneByOrFail(Ticket, { id: before.id }),
      alreadyApplied: false,
      corrected: true,
    };
  }

  // --- Piezas ---

  /** Un turno de ESTE médico de este negocio; si no, 404. */
  private async mine(doctor: DoctorSession, id: string): Promise<Ticket> {
    const ticket = await this.ticketRepository.findOneBy({
      id,
      businessId: doctor.businessId,
    });
    if (!ticket) throw new NotFoundException(TICKET_NOT_FOUND);
    if (ticket.professionalId !== doctor.professionalId)
      throw new NotFoundException(NOT_IN_YOUR_AGENDA);
    return ticket;
  }

  /**
   * Desde dónde llama: SU consultorio del día, nunca uno de la pantalla. Y
   * tiene que atender (servicio y consultorio activos).
   */
  private async callingOffice(
    doctor: DoctorSession,
    today: string,
  ): Promise<Office> {
    const { professional, outOfUse } = await this.appointments.doctorOfDay(
      doctor.businessId,
      doctor.professionalId,
      today,
    );
    if (!professional?.office) throw new BadRequestException(NO_OFFICE);
    if (outOfUse) throw new BadRequestException(outOfUse);
    return professional.office;
  }

  /** Su turno abierto de hoy (el último llamado). */
  openOf(m: EntityManager, doctor: DoctorSession, today: string) {
    return m.findOne(Ticket, {
      where: {
        businessId: doctor.businessId,
        professionalId: doctor.professionalId,
        date: today,
        status: In(OPEN),
      },
      order: { calledAt: { direction: 'DESC', nulls: 'LAST' } },
    });
  }

  private async queueOf(
    m: EntityManager,
    doctor: DoctorSession,
    today: string,
  ) {
    const waiting = await m.find(Ticket, {
      where: {
        businessId: doctor.businessId,
        professionalId: doctor.professionalId,
        date: today,
        status: TicketStatus.WAITING,
      },
    });
    return waiting.sort(ticketOrder);
  }

  /** El abierto real tiene que ser el que ve la pantalla; si no, 409 sin tocar nada. */
  private requireExpectedOpen(
    open: Ticket | null,
    expected: string | null,
    timeZone: string,
    message: (patient: string) => string,
  ) {
    if (!open || open.id === expected) return;
    throw new ConflictException({
      statusCode: HttpStatus.CONFLICT,
      code: 'stale_screen',
      message: message(patientRef(open)),
      openTicket: toDoctorTicket(open, timeZone),
    });
  }

  /** Antes de su hora, o tardío con puntuales esperando: se pregunta (409). */
  private async requireConfirmation(
    m: EntityManager,
    doctor: DoctorSession,
    candidate: Ticket,
    queue: Ticket[],
    confirmedFor: string | undefined,
    ctx: Context,
  ) {
    if (!candidate.appointmentAt || confirmedFor === candidate.id) return;
    const now = new Date();
    if (candidate.appointmentAt <= now && !missedAppointment(candidate)) return;
    const scheduled = await m.find(Appointment, {
      where: {
        businessId: doctor.businessId,
        professionalId: doctor.professionalId,
        date: ctx.today,
        status: AppointmentStatus.SCHEDULED,
      },
      select: { id: true, startsAt: true },
    });
    const confirmation = callConfirmation({
      ticket: candidate,
      queue,
      scheduledToday: scheduled.map((a) => a.startsAt),
      now,
      confirmedFor,
      appointmentTime: wallClockOf(candidate.appointmentAt, ctx.timeZone).time,
    });
    if (confirmation)
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'confirm_call',
        message: confirmationMessage(confirmation),
        confirmation,
      });
  }

  /** Pasa a CALLED solo si sigue WAITING. */
  private async claim(
    m: EntityManager,
    id: string,
    officeId: string,
    doctor: DoctorSession,
    now: Date,
  ): Promise<boolean> {
    const claimed = await m
      .createQueryBuilder()
      .update(Ticket)
      .set({
        status: TicketStatus.CALLED,
        officeId,
        calledBy: doctor.professionalId,
        calledAt: now,
        timesCalled: () => '"timesCalled" + 1',
      })
      .where('id = :id', { id })
      .andWhere('status = :waiting', { waiting: TicketStatus.WAITING })
      .execute();
    if (!claimed.affected) return false;
    // El PRIMER llamado se graba una sola vez: contra él se mide la espera.
    await m.update(
      Ticket,
      { id, firstCalledAt: IsNull() },
      { firstCalledAt: now },
    );
    return true;
  }

  private async appointmentAttended(m: EntityManager, id: string | null) {
    if (id)
      await m.update(
        Appointment,
        { id, status: AppointmentStatus.ARRIVED },
        { status: AppointmentStatus.ATTENDED },
      );
  }

  private async appointmentBack(m: EntityManager, id: string | null) {
    if (id)
      await m.update(
        Appointment,
        { id, status: AppointmentStatus.ATTENDED },
        { status: AppointmentStatus.ARRIVED },
      );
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

  private answer(done: Done, ctx: Context) {
    return {
      ticket: toDoctorTicket(done.ticket, ctx.timeZone),
      alreadyApplied: done.alreadyApplied,
    };
  }

  // --- Rastro: nunca tumba la acción (`record` no lanza al guardar) ---

  private async recordCall(
    doctor: DoctorSession,
    done: { ticket: Ticket; skipped: number },
    office: Office,
  ) {
    const { ticket } = done;
    const detail = {
      ticketId: ticket.id,
      profesional: doctor.name,
      consultorio: office.name,
      vecesLlamado: ticket.timesCalled,
    };
    await this.record(EVENTS.TURNO_LLAMADO, doctor, ticket, detail);
    const beforeTime = Boolean(
      ticket.appointmentAt &&
      ticket.appointmentAt > (ticket.calledAt ?? new Date()),
    );
    if (done.skipped > 0 || beforeTime)
      await this.record(EVENTS.TURNO_LLAMADO, doctor, ticket, {
        ...detail,
        fueraDeOrden: true,
        saltados: done.skipped,
        antesDeHora: beforeTime,
        llegoTarde: missedAppointment(ticket),
      });
  }

  private async recordClose(
    doctor: DoctorSession,
    wanted: CloseStatus,
    done: { ticket: Ticket; alreadyApplied: boolean; corrected: boolean },
  ) {
    // El cierre del médico entró (también un reenvío): deja de ser un aviso.
    this.unrecordedCloses.resolve(done.ticket.id);
    if (done.alreadyApplied) return;
    this.publishClose(doctor, done);
    await this.record(
      wanted === TicketStatus.ATTENDED
        ? EVENTS.TURNO_ATENDIDO
        : EVENTS.TURNO_AUSENTE,
      doctor,
      done.ticket,
      {
        ticketId: done.ticket.id,
        profesional: doctor.name,
        ...(done.corrected ? { corrigeCierreAutomatico: true } : {}),
      },
    );
  }

  // --- Avisos en vivo (SPEC-18): después de confirmar, nunca tumban la acción ---

  /**
   * `ticket.called` con la casilla del llamado, la misma que trae la foto de
   * la cartelera (SPEC-19): con el nombre siempre (SPEC-42) y el documento
   * solo si una columna activa lo pide.
   */
  private announce(doctor: DoctorSession, ticket: Ticket, repeated: boolean) {
    return this.realtime.publishSafely(doctor.businessId, async () => {
      if (!ticket.officeId) return [];
      const found = await this.board.slotOf(
        doctor.businessId,
        ticket.officeId,
        ticket.professionalId,
      );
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
      // El consultorio no se ve en la cartelera (fuera de uso): leído aparte.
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
        seat: seatOf(office.id, ticket.professionalId),
        serviceId: ticket.serviceId,
        serviceName: service?.name ?? '',
        professionalId: ticket.professionalId,
        professionalName: doctor.name,
        ticketId: ticket.id,
        calledAt: (ticket.calledAt ?? new Date()).toISOString(),
        timesCalled: ticket.timesCalled,
      };
      const voice = await this.board.voiceFor(doctor.businessId, {
        ...base,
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
          patientName: ticket.patientName?.trim() || null,
          voiceId: voiceIdOf(base),
        },
        ...(voice ? { voice } : {}),
      };
      return [event];
    });
  }

  /**
   * Cierre a mano: el consultorio queda libre. La corrección de un automático
   * no lo libera (ya muestra a otro paciente): avisa a la fila.
   */
  private publishClose(
    doctor: DoctorSession,
    done: { ticket: Ticket; corrected: boolean },
  ) {
    const { ticket } = done;
    if (done.corrected)
      this.realtime.queuesChanged(doctor.businessId, [
        { serviceId: ticket.serviceId, professionalId: ticket.professionalId },
      ]);
    else if (ticket.officeId)
      this.realtime.publish(doctor.businessId, {
        type: 'office.freed',
        officeId: ticket.officeId,
        seat: seatOf(ticket.officeId, ticket.professionalId),
      });
  }

  private async record(
    type: SecurityEventType,
    doctor: DoctorSession,
    ticket: Ticket,
    detail: Record<string, unknown>,
  ) {
    try {
      await this.securityEvents.record({
        businessId: doctor.businessId,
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
