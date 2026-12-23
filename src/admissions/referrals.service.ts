import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, MoreThan, Not } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import { whyOfficeOutOfUse } from '../appointments/helpers/attends';
import { wallClockOf } from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { UserReferralOffice } from '../auth/entities/user-referral-office.entity';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { DOCTOR_INACTIVITY_MS } from '../doctor-access/doctor-session.service';
import { ProfessionalSession } from '../doctor-access/entities/professional-session.entity';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { Professional } from '../professionals/entities/professional.entity';
import { Ticket } from '../tickets/entities/ticket.entity';
import { IN_ROOM, TicketStatus } from '../tickets/interfaces/ticket-status';
import { TicketsService } from '../tickets/tickets.service';
import { personKey } from './helpers/admission-rules';
import {
  APPOINTMENT_GONE,
  DOCTOR_CALLED_HER,
  doctorHere,
  NO_DOCTOR_TODAY,
  NOT_YOUR_OFFICE,
  OFFICE_IS_DESK,
  OFFICE_NOT_FOUND,
  pickDoctor,
} from './helpers/referral-rules';

/** El negocio, su día y su zona horaria. */
export interface Day {
  businessId: string;
  today: string;
  timeZone: string;
}

export interface DestinationDoctor {
  id: string;
  name: string;
  serviceName: string;
  /** En su fila ahora. */
  waiting: number;
  /** Entró con su PIN o le quedan citas hoy. */
  here: boolean;
  hours: { from: string; to: string } | null;
}

/** Un consultorio al que se puede enviar (`GET /admissions/destinations`). */
export interface Destination {
  office: {
    id: string;
    name: string;
    number: number | null;
    roomName: string | null;
    floor: string | null;
  };
  available: boolean;
  reason: string | null;
  doctors: DestinationDoctor[];
}

/** A dónde se envió a una persona de admisiones. */
export interface Referral {
  ticketId: string;
  status: TicketStatus;
  office: { id: string; name: string; number: number | null } | null;
  professional: { id: string; name: string } | null;
}

export interface Target {
  office: Office;
  professional: Professional;
}

interface Choice {
  officeId: string;
  professionalId?: string;
  confirmNotHere?: boolean;
}

const officeRef = (o: Office) => ({
  id: o.id,
  name: o.name,
  number: effectiveNumber(o),
});

/**
 * ENVIAR AL CONSULTORIO (SPEC-41): a qué consultorios puede enviar cada
 * admisionista, con qué médico, y el turno que nace en la fila de ese médico.
 * Las transacciones y los avisos son de `AdmissionsService`.
 */
@Injectable()
export class ReferralsService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly tickets: TicketsService,
    private readonly appointments: AppointmentsService,
  ) {}

  /** `GET /admissions/destinations` (reglas 10 y 11). */
  async destinations(
    user: AuthenticatedUser,
    day: Day,
  ): Promise<Destination[]> {
    const offices = await this.officesOf(user, day.businessId);
    if (offices.length === 0) return [];
    const doctors = await this.doctorsIn(day, offices);
    const all = offices.map((office): Destination => {
      const outOfUse = whyOfficeOutOfUse(office);
      const here = outOfUse ? [] : (doctors.get(office.id) ?? []);
      return {
        office: {
          ...officeRef(office),
          roomName: office.room?.name ?? null,
          floor: office.room?.floor ?? null,
        },
        available: here.length > 0,
        reason: outOfUse ?? (here.length ? null : NO_DOCTOR_TODAY),
        doctors: here.map((d) => d.view),
      };
    });
    // Al administrador, solo los que hoy tienen médico: no hay lista suya.
    return user.role === UserRole.ADMIN ? all.filter((d) => d.available) : all;
  }

  /** El consultorio y el médico elegidos, o por qué no. */
  async target(
    user: AuthenticatedUser,
    day: Day,
    choice: Choice,
  ): Promise<Target> {
    const [office] = await this.officesOf(
      user,
      day.businessId,
      choice.officeId,
    );
    if (!office) {
      if (user.role !== UserRole.ADMIN)
        throw new ForbiddenException(NOT_YOUR_OFFICE);
      const exists = await this.manager.existsBy(Office, {
        id: choice.officeId,
        businessId: day.businessId,
      });
      throw exists
        ? new BadRequestException(OFFICE_IS_DESK)
        : new NotFoundException(OFFICE_NOT_FOUND);
    }
    const outOfUse = whyOfficeOutOfUse(office);
    if (outOfUse) throw new BadRequestException(outOfUse);

    const doctors = (await this.doctorsIn(day, [office])).get(office.id) ?? [];
    const picked = pickDoctor(
      doctors.map((d) => ({ ...d, id: d.view.id, here: d.view.here })),
      choice.professionalId,
    );
    if ('problem' in picked) throw new BadRequestException(picked.problem);
    const { professional, view } = picked.doctor;
    if (!view.here && !choice.confirmNotHere)
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'doctor_not_here',
        message: `${professional.name} no tiene más citas hoy y no ha entrado a su consultorio. ¿Enviarla de todas formas?`,
      });
    return { office, professional };
  }

  /**
   * El turno en la fila del médico, dentro de la transacción de quien llama.
   * Toma el candado del médico (y el del anterior, si se cambia de destino).
   */
  async send(
    m: EntityManager,
    input: {
      day: Day;
      from: Ticket;
      target: Target;
      userId: string;
      confirmDuplicate?: boolean;
      withAppointment?: boolean;
    },
  ): Promise<{ ticket: Ticket; already: boolean; moved: Ticket | null }> {
    const { day, from, target } = input;
    const { professional } = target;
    const sent = {
      referredFromId: from.id,
      status: Not(TicketStatus.CANCELLED),
    };
    const before = await m.findOneBy(Ticket, sent);
    // En orden fijo: dos envíos cruzados no se abrazan.
    const locks = new Set([professional.id]);
    if (before?.professionalId) locks.add(before.professionalId);
    for (const id of [...locks].sort())
      await this.tickets.lockProfessional(m, id);

    // Ya con el candado: el médico pudo llamarla mientras tanto.
    const previous = await m.findOneBy(Ticket, sent);
    if (
      previous?.professionalId === professional.id &&
      IN_ROOM.includes(previous.status)
    )
      return { ticket: previous, already: true, moved: null };
    if (previous) {
      const cancelled = await m.update(
        Ticket,
        { id: previous.id, status: TicketStatus.WAITING },
        {
          status: TicketStatus.CANCELLED,
          closedAt: new Date(),
          closedBy: input.userId,
        },
      );
      if (!cancelled.affected) {
        const doctor = previous.professionalId
          ? await m.findOneBy(Professional, { id: previous.professionalId })
          : null;
        throw new ConflictException(DOCTOR_CALLED_HER(doctor?.name ?? null));
      }
      // SPEC-48, regla 3: donde ese médico todavía no llegó.
      if (previous.appointmentId)
        await m.update(
          Appointment,
          { id: previous.appointmentId, status: AppointmentStatus.ARRIVED },
          { status: AppointmentStatus.SCHEDULED },
        );
    }
    if (input.withAppointment) {
      const ticket = await this.arrive(m, input);
      return { ticket, already: false, moved: previous };
    }
    if (!input.confirmDuplicate)
      await this.requireNotThere(m, day, target, from.patientName ?? '');

    const ticket = await this.tickets.createReferred(m, {
      from,
      professionalId: professional.id,
      service: professional.service!,
      registeredBy: input.userId,
    });
    return { ticket, already: false, moved: previous };
  }

  /** Turno de admisión → a dónde se envió. */
  async of(day: Day, ticketIds: string[]): Promise<Map<string, Referral>> {
    const out = new Map<string, Referral>();
    if (ticketIds.length === 0) return out;
    const sent = await this.manager.find(Ticket, {
      where: {
        businessId: day.businessId,
        referredFromId: In(ticketIds),
        status: Not(TicketStatus.CANCELLED),
      },
      relations: { office: true },
    });
    if (sent.length === 0) return out;
    // Mientras espera, el consultorio es el que su médico tiene HOY.
    const doctors = new Map(
      (await this.appointments.doctorsOfDay(day.businessId, day.today)).map(
        ({ professional: p }) => [p.id, p],
      ),
    );
    for (const t of sent) {
      const doctor = t.professionalId
        ? doctors.get(t.professionalId)
        : undefined;
      const office = t.office ?? doctor?.office ?? null;
      out.set(t.referredFromId!, {
        ticketId: t.id,
        status: t.status,
        office: office ? officeRef(office) : null,
        professional: doctor ? { id: doctor.id, name: doctor.name } : null,
      });
    }
    return out;
  }

  // --- Por dentro ---

  /** Regla 10: los suyos; el administrador, todos. Nunca una ventanilla de admisión. */
  private async officesOf(
    user: AuthenticatedUser,
    businessId: string,
    onlyId?: string,
  ): Promise<Office[]> {
    let ids: string[] | null = onlyId ? [onlyId] : null;
    if (user.role !== UserRole.ADMIN) {
      const mine = await this.manager.find(UserReferralOffice, {
        where: { userId: user.id, ...(onlyId ? { officeId: onlyId } : {}) },
      });
      ids = mine.map((r) => r.officeId);
    }
    if (ids?.length === 0) return [];
    const offices = await this.manager.find(Office, {
      where: { businessId, ...(ids ? { id: In(ids) } : {}) },
      relations: { service: true, room: true },
      order: { name: 'ASC' },
    });
    return offices.filter((o) => !o.service?.isAdmissions);
  }

  /** Consultorio → los médicos que HOY atienden en él, con su espera y sus horas. */
  private async doctorsIn(day: Day, offices: readonly Office[]) {
    const ids = new Set(offices.map((o) => o.id));
    const doctors = (
      await this.appointments.doctorsOfDay(day.businessId, day.today)
    ).filter(
      ({ professional: p, attends }) =>
        attends && p.officeId && p.service && ids.has(p.officeId),
    );
    const out = new Map<
      string,
      { professional: Professional; view: DestinationDoctor }[]
    >();
    if (doctors.length === 0) return out;
    const doctorIds = doctors.map((d) => d.professional.id);
    const [waiting, appointments, sessions] = await Promise.all([
      this.manager.find(Ticket, {
        where: {
          businessId: day.businessId,
          date: day.today,
          professionalId: In(doctorIds),
          status: TicketStatus.WAITING,
        },
        select: { id: true, professionalId: true },
      }),
      this.manager.find(Appointment, {
        where: {
          businessId: day.businessId,
          date: day.today,
          professionalId: In(doctorIds),
          status: Not(AppointmentStatus.CANCELLED),
        },
        select: { id: true, professionalId: true, startsAt: true },
        order: { startsAt: 'ASC' },
      }),
      this.manager.find(ProfessionalSession, {
        where: {
          professionalId: In(doctorIds),
          revokedAt: IsNull(),
          lastActivityAt: MoreThan(new Date(Date.now() - DOCTOR_INACTIVITY_MS)),
        },
        select: { id: true, professionalId: true },
      }),
    ]);
    const count = new Map<string, number>();
    for (const t of waiting)
      count.set(t.professionalId!, (count.get(t.professionalId!) ?? 0) + 1);
    const hours = new Map<string, { from: string; to: string }>();
    for (const a of appointments) {
      const { time } = wallClockOf(a.startsAt, day.timeZone);
      const known = hours.get(a.professionalId);
      hours.set(a.professionalId, { from: known?.from ?? time, to: time });
    }
    const inside = new Set(sessions.map((s) => s.professionalId));
    const now = wallClockOf(new Date(), day.timeZone).time;
    for (const { professional: p } of doctors) {
      const shift = hours.get(p.id) ?? null;
      out.set(p.officeId!, [
        ...(out.get(p.officeId!) ?? []),
        {
          professional: p,
          view: {
            id: p.id,
            name: p.name,
            serviceName: p.service!.name,
            waiting: count.get(p.id) ?? 0,
            here: doctorHere({
              session: inside.has(p.id),
              lastAppointment: shift?.to ?? null,
              now,
            }),
            hours: shift,
          },
        },
      ]);
    }
    return out;
  }

  /**
   * SPEC-48: la llegada de su cita con ese médico, con el candado ya tomado.
   * El turno es el de la cita (su hora y su puesto), enlazado a la admisión.
   */
  private async arrive(
    m: EntityManager,
    input: { day: Day; from: Ticket; target: Target; userId: string },
  ): Promise<Ticket> {
    const { day, from, target } = input;
    const booked = await this.bookedToday(
      m,
      day,
      target.professional.id,
      from.patientName ?? '',
    );
    const marked =
      booked &&
      (await m.update(
        Appointment,
        {
          id: booked.id,
          status: AppointmentStatus.SCHEDULED,
          professionalId: booked.professionalId,
          startsAt: booked.startsAt,
        },
        { status: AppointmentStatus.ARRIVED },
      ));
    if (!booked || !marked?.affected)
      throw new ConflictException(APPOINTMENT_GONE(target.professional.name));
    return this.tickets.createOnArrival(m, booked, {
      patientFirstName: from.patientFirstName,
      registeredBy: input.userId,
      referredFromId: from.id,
    });
  }

  /** Su cita de hoy con ese médico, si todavía no ha llegado (la primera). */
  private async bookedToday(
    m: EntityManager,
    day: Day,
    professionalId: string,
    fullName: string,
  ): Promise<Appointment | null> {
    const key = personKey(fullName);
    const pending = await m.find(Appointment, {
      where: {
        businessId: day.businessId,
        date: day.today,
        professionalId,
        status: AppointmentStatus.SCHEDULED,
      },
      order: { startsAt: 'ASC' },
    });
    return pending.find((a) => personKey(a.patientName ?? '') === key) ?? null;
  }

  /** La misma persona ya en la fila de ese médico, o con cita hoy sin llegar. */
  private async requireNotThere(
    m: EntityManager,
    day: Day,
    { professional }: Target,
    fullName: string,
  ) {
    const key = personKey(fullName);
    const where = {
      businessId: day.businessId,
      date: day.today,
      professionalId: professional.id,
    };
    const there = (
      await m.find(Ticket, { where: { ...where, status: In(IN_ROOM) } })
    ).find((t) => personKey(t.patientName ?? '') === key);
    if (there)
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'already_waiting',
        message: `${there.patientName} ya está en la fila de ${professional.name}. ¿Enviarla otra vez?`,
      });
    const booked = await this.bookedToday(m, day, professional.id, fullName);
    if (booked) {
      const { time } = wallClockOf(booked.startsAt, day.timeZone);
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'has_appointment',
        message: `${booked.patientName} tiene cita hoy a las ${time} con ${professional.name}. ¿Registrar la llegada de su cita?`,
        appointment: {
          id: booked.id,
          time,
          professionalName: professional.name,
        },
      });
    }
  }
}
