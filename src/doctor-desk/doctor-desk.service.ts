import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { Appointment } from '../appointments/entities/appointment.entity';
import { isValidDate, wallClockOf } from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import type { DoctorSession } from '../doctor-access/doctor-session.service';
import { effectiveNumber } from '../offices/helpers/office-number';
import { buildAgenda } from '../tickets/helpers/doctor-agenda';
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

    const [place, current, queue, appointments, window] = await Promise.all([
      this.appointments.doctorOfDay(businessId, professionalId, ctx.today),
      // El paciente que tiene enfrente es SIEMPRE el de hoy, mire el día que mire.
      this.calls.openOf(this.appointmentRepository.manager, doctor, ctx.today),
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
    ]);
    const ticketOf = await this.tickets.currentOf(
      businessId,
      appointments.map((a) => a.id),
    );

    const { professional, outOfUse } = place;
    const office = professional?.office ?? null;
    const view = (t: Parameters<typeof toDoctorTicket>[0]) =>
      toDoctorTicket(t, ctx.timeZone);
    const agenda = buildAgenda(
      appointments.map((appointment) => ({
        appointment,
        ticket: ticketOf.get(appointment.id) ?? null,
      })),
      window,
    );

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
      agenda: agenda.map((entry) => ({
        appointmentId: entry.appointment.id,
        patientName: entry.appointment.patientName,
        document: entry.appointment.patientDocument,
        appointmentTime: wallClockOf(entry.appointment.startsAt, ctx.timeZone)
          .time,
        group: entry.group,
        ticket: entry.ticket ? view(entry.ticket) : null,
        queuePosition: entry.queuePosition,
        recoverable: entry.recoverable,
        recallEndedAt: entry.recallEndedAt,
      })),
    };
  }
}
