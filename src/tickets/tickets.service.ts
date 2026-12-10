import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import { wallClockOf } from '../appointments/helpers/local-time';
import { assertAnySection } from '../auth/helpers/section-access';
import { requireBusiness } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { OfficeAssignmentsService } from '../office-assignments/office-assignments.service';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { Professional } from '../professionals/entities/professional.entity';
import { Service } from '../services/entities/service.entity';
import { Ticket } from './entities/ticket.entity';
import {
  ahead,
  currentTicketOf,
  missedAppointment,
  nextCode,
  queueKeyOnArrival,
  ticketOrder,
} from './helpers/queue';
import { closeData } from './helpers/calls';
import { IN_ROOM, TicketStatus } from './interfaces/ticket-status';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';

export const TICKET_NOT_FOUND = 'El turno indicado no existe.';

/** Quien registra llegadas: admisiones, Citas o la Agenda (como el monolito). */
export const ARRIVAL_SECTIONS = ['arrivals', 'appointments', 'agenda'] as const;

/** El turno tal como lo ve una pantalla con sesión. */
export function toPublicTicket(ticket: Ticket, timeZone: string) {
  return {
    id: ticket.id,
    code: ticket.code,
    status: ticket.status,
    date: ticket.date,
    serviceId: ticket.serviceId,
    professionalId: ticket.professionalId,
    appointmentId: ticket.appointmentId,
    appointmentTime: ticket.appointmentAt
      ? wallClockOf(ticket.appointmentAt, timeZone).time
      : null,
    arrivedAt: ticket.arrivedAt.toISOString(),
    late: missedAppointment(ticket),
  };
}

@Injectable()
export class TicketsService {
  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    private readonly officeAssignments: OfficeAssignmentsService,
  ) {}

  private get manager(): EntityManager {
    return this.ticketRepository.manager;
  }

  /**
   * El candado de un médico hasta el fin de la transacción: lo comparten sus
   * llegadas y (SPEC-14) sus llamados, para que nunca vayan dos a la vez.
   */
  async lockProfessional(manager: EntityManager, professionalId: string) {
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `tickets:professional:${professionalId}`,
    ]);
  }

  /**
   * El turno que nace de una llegada. Dentro de la transacción y con el
   * candado del médico ya tomado; el del código lo toma aquí.
   */
  async createOnArrival(
    manager: EntityManager,
    appointment: Appointment,
    prefix: string,
  ): Promise<Ticket> {
    const { businessId, date, professionalId } = appointment;
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `tickets:code:${businessId}:${date}:${prefix}`,
    ]);
    const [used, waiting] = await Promise.all([
      manager
        .createQueryBuilder(Ticket, 't')
        .select('t.code', 'code')
        .where('t.businessId = :businessId', { businessId })
        .andWhere('t.date = :date', { date })
        .andWhere('t.code LIKE :start', { start: `${prefix}-%` })
        .getRawMany<{ code: string }>(),
      manager.find(Ticket, {
        where: {
          businessId,
          date,
          professionalId,
          status: TicketStatus.WAITING,
        },
        select: { queueKey: true, appointmentAt: true, arrivedAt: true },
      }),
    ]);
    // La llegada y el puesto, del MISMO instante: si no, la marca "tarde"
    // podría contradecir el puesto.
    const arrivedAt = new Date();
    return manager.save(
      manager.create(Ticket, {
        businessId,
        code: nextCode(
          prefix,
          used.map((u) => u.code),
        ),
        serviceId: appointment.serviceId,
        status: TicketStatus.WAITING,
        date,
        arrivedAt,
        queueKey: queueKeyOnArrival({
          appointmentAt: appointment.startsAt,
          arrivedAt,
          waiting,
        }),
        appointmentId: appointment.id,
        professionalId,
        appointmentAt: appointment.startsAt,
        patientName: appointment.patientName,
      }),
    );
  }

  /**
   * El cierre automático: el de "llamar al siguiente" (`closedBy` null, SPEC-15)
   * o el de fin de jornada (`CLOSED_BY_END_OF_DAY`, SPEC-16). Con la fila
   * bloqueada y solo si sigue abierta, para no pisar un "Atendido" o "No se
   * presentó" simultáneo. Su cita pasa a atendida. `true` si lo cerró.
   */
  async closeAutomatically(
    manager: EntityManager,
    id: string,
    now: Date,
    closedBy: string | null,
  ): Promise<boolean> {
    const locked = await manager.query<{ appointmentId: string | null }[]>(
      `SELECT "appointmentId" FROM tickets
       WHERE id = $1 AND status IN ('CALLED', 'IN_SERVICE') FOR UPDATE`,
      [id],
    );
    if (!locked[0]) return false;
    await manager.update(
      Ticket,
      { id },
      closeData(TicketStatus.ATTENDED, closedBy, true, now),
    );
    const appointmentId = locked[0].appointmentId;
    if (appointmentId)
      await manager.update(
        Appointment,
        { id: appointmentId, status: AppointmentStatus.ARRIVED },
        { status: AppointmentStatus.ATTENDED },
      );
    return true;
  }

  /** El turno vigente de cada cita (`currentTicketOf`). */
  async currentOf(
    businessId: string,
    appointmentIds: readonly string[],
    manager: EntityManager = this.manager,
  ): Promise<Map<string, Ticket>> {
    if (appointmentIds.length === 0) return new Map();
    const tickets = await manager.find(Ticket, {
      where: { businessId, appointmentId: In([...new Set(appointmentIds)]) },
      order: { arrivedAt: 'DESC', createdAt: 'DESC' },
    });
    return currentTicketOf(tickets);
  }

  /** Se va con su cita a otro médico SOLO si sigue en espera; conserva código y puesto. */
  async moveWaiting(
    manager: EntityManager,
    ticketId: string,
    target: { professionalId: string; serviceId: string },
  ): Promise<boolean> {
    const moved = await manager.update(
      Ticket,
      { id: ticketId, status: TicketStatus.WAITING },
      target,
    );
    return Boolean(moved.affected);
  }

  /** Turnos de hoy del médico que siguen en la sala (`enSala` del monolito). */
  patientsInRoom(
    businessId: string,
    professionalId: string,
    date: string,
  ): Promise<number> {
    return this.ticketRepository.count({
      where: { businessId, professionalId, date, status: In(IN_ROOM) },
    });
  }

  /** La fila de hoy de un médico, en el orden en que se atiende. */
  async queueOf(
    businessId: string,
    professionalId: string,
    date: string,
  ): Promise<Ticket[]> {
    const waiting = await this.ticketRepository.find({
      where: {
        businessId,
        professionalId,
        date,
        status: TicketStatus.WAITING,
      },
    });
    return waiting.sort(ticketOrder);
  }

  /** `GET /tickets/:id/receipt`. */
  async receiptFor(user: AuthenticatedUser, id: string) {
    assertAnySection(user, ...ARRIVAL_SECTIONS);
    const businessId = requireBusiness(user);
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    const ticket = await this.ticketRepository.findOneBy({ id, businessId });
    if (!ticket) throw new NotFoundException(TICKET_NOT_FOUND);
    return this.receipt(ticket, timeZone);
  }

  /**
   * Lo que admisiones le dicta al paciente. El consultorio: el del turno si ya
   * lo llamaron; si no, el del DÍA de su médico (temporal o habitual).
   */
  async receipt(ticket: Ticket, timeZone: string) {
    const { businessId } = ticket;
    const [service, professional] = await Promise.all([
      this.manager.findOneBy(Service, { id: ticket.serviceId }),
      ticket.professionalId
        ? this.manager.findOneBy(Professional, {
            id: ticket.professionalId,
            businessId,
          })
        : null,
    ]);
    let officeId = ticket.officeId;
    if (!officeId && professional) {
      const temporary = (
        await this.officeAssignments.ofDay(businessId, ticket.date)
      ).get(professional.id);
      officeId = temporary?.officeId ?? professional.officeId;
    }
    const office = officeId
      ? await this.manager.findOneBy(Office, { id: officeId, businessId })
      : null;
    const queue =
      ticket.status === TicketStatus.WAITING && ticket.professionalId
        ? await this.queueOf(businessId, ticket.professionalId, ticket.date)
        : [];
    const shown = toPublicTicket(ticket, timeZone);
    return {
      ticketId: ticket.id,
      code: ticket.code,
      service: service?.name ?? null,
      professional: professional?.name ?? null,
      professionalId: ticket.professionalId,
      officeId: office?.id ?? null,
      office: office?.name ?? null,
      officeNumber: office ? effectiveNumber(office) : null,
      appointmentTime: shown.appointmentTime,
      patientName: ticket.patientName,
      ticketStatus: ticket.status,
      late: shown.late,
      ahead: queue.length ? ahead(queue, ticket) : 0,
    };
  }
}
