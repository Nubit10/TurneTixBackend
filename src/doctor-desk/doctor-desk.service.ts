import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import { isValidDate, wallClockOf } from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import type { DoctorSession } from '../doctor-access/doctor-session.service';
import { effectiveNumber } from '../offices/helpers/office-number';
import { Ticket } from '../tickets/entities/ticket.entity';
import { buildAgenda } from '../tickets/helpers/doctor-agenda';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import { TicketsService } from '../tickets/tickets.service';
import {
  NO_OFFICE,
  TicketCallsService,
  toDoctorTicket,
} from './ticket-calls.service';

export const INVALID_DATE = 'La fecha no es válida. Usa el formato AAAA-MM-DD.';

/**
 * Lo que ve el médico en su consultorio (SPEC-15): quién es, su consultorio
 * del día, el paciente que tiene enfrente, su fila y su agenda.
 */
@Injectable()
export class DoctorDeskService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    private readonly appointments: AppointmentsService,
    private readonly tickets: TicketsService,
    private readonly calls: TicketCallsService,
  ) {}

  async desk(doctor: DoctorSession, date?: string) {
    const ctx = await this.calls.context(doctor);
    const day = date ?? ctx.today;
    if (!isValidDate(day)) throw new BadRequestException(INVALID_DATE);
    const { businessId, professionalId } = doctor;

    const [place, current, queue, appointments, window, walkIns] =
      await Promise.all([
        this.appointments.doctorOfDay(businessId, professionalId, ctx.today),
        // El paciente que tiene enfrente es SIEMPRE el de hoy, mire el día que mire.
        this.calls.openOf(
          this.appointmentRepository.manager,
          doctor,
          ctx.today,
        ),
        this.tickets.queueOf(businessId, professionalId, ctx.today),
        this.appointmentRepository.find({
          where: {
            businessId,
            professionalId,
            date: day,
            status: Not(AppointmentStatus.CANCELLED),
          },
          order: { startsAt: 'ASC' },
        }),
        this.calls.recallWindow(doctor, ctx),
        // SPEC-41: las personas de ese día sin cita (las envió admisiones).
        this.appointmentRepository.manager.find(Ticket, {
          where: {
            businessId,
            professionalId,
            date: day,
            appointmentId: IsNull(),
            status: Not(TicketStatus.CANCELLED),
          },
        }),
      ]);
    const ticketOf = await this.tickets.currentOf(
      businessId,
      appointments.map((a) => a.id),
    );

    const { professional, outOfUse } = place;
    const office = professional?.office ?? null;
    const view = (t: Parameters<typeof toDoctorTicket>[0]) =>
      toDoctorTicket(t, ctx.timeZone);
    // Juntas: el puesto en la fila cuenta a las que tienen cita y a las que no.
    const entries = buildAgenda<{ booked: Appointment | null }, Ticket>(
      [
        ...appointments.map((a) => ({
          appointment: { startsAt: a.startsAt, booked: a },
          ticket: ticketOf.get(a.id) ?? null,
        })),
        ...walkIns.map((ticket) => ({
          appointment: { startsAt: ticket.arrivedAt, booked: null },
          ticket,
        })),
      ],
      window,
    );
    const status = (entry: (typeof entries)[number]) => ({
      group: entry.group,
      ticket: entry.ticket ? view(entry.ticket) : null,
      queuePosition: entry.queuePosition,
      recoverable: entry.recoverable,
      recallEndedAt: entry.recallEndedAt,
    });

    return {
      professional: { id: professionalId, name: doctor.name },
      office: office
        ? {
            id: office.id,
            name: office.name,
            number: effectiveNumber(office),
            isActive: office.isActive,
          }
        : null,
      service: professional?.service
        ? { id: professional.service.id, name: professional.service.name }
        : null,
      outOfUse: outOfUse ?? (office ? null : NO_OFFICE),
      date: day,
      currentTicket: current ? view(current) : null,
      queue: queue.map(view),
      agenda: entries.flatMap((entry) => {
        const { booked } = entry.appointment;
        if (!booked) return [];
        return [
          {
            appointmentId: booked.id,
            patientName: booked.patientName,
            document: booked.patientDocument,
            appointmentTime: wallClockOf(booked.startsAt, ctx.timeZone).time,
            ...status(entry),
          },
        ];
      }),
      referred: entries.flatMap((entry) =>
        entry.appointment.booked ? [] : [status(entry)],
      ),
    };
  }
}
