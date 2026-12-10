import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThanOrEqual, Not, Repository } from 'typeorm';
import { Appointment } from '../../appointments/entities/appointment.entity';
import { shiftFromTimes } from '../../appointments/helpers/booking-shift';
import {
  addDays,
  todayIn,
  wallClockOf,
} from '../../appointments/helpers/local-time';
import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';
import { Business } from '../../businesses/entities/business.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import { seatOf } from '../../realtime/interfaces/realtime-event';
import { RealtimeService } from '../../realtime/realtime.service';
import { INITIAL_SETTINGS } from '../../settings/helpers/initial-settings';
import { SettingsService } from '../../settings/settings.service';
import { Ticket } from '../../tickets/entities/ticket.entity';
import { CLOSED_BY_END_OF_DAY, OPEN } from '../../tickets/helpers/calls';
import {
  ClosingSettings,
  closingTimeOf,
  earliestClosing,
  latestTime,
  ticketExpires,
} from '../../tickets/helpers/closing-time';
import { TicketsService } from '../../tickets/tickets.service';

/** Ayer basta con el servidor encendido; la semana cubre uno que estuvo apagado. */
export const DAYS_BACK = 7;

/**
 * El barrido de fin de jornada (SPEC-16; monolito
 * `barrido-fin-de-jornada.ts`): cierra como "sin confirmar" los turnos que
 * siguen abiertos después de la hora de cierre de su médico. No sabe de
 * temporizadores: lo llama `EndOfDayJob`. Nunca tumba nada.
 */
@Injectable()
export class EndOfDayService {
  private readonly logger = new Logger(EndOfDayService.name);

  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    private readonly tickets: TicketsService,
    private readonly settings: SettingsService,
    private readonly realtime: RealtimeService,
  ) {}

  private get manager() {
    return this.ticketRepository.manager;
  }

  /** Una vuelta para todos los negocios. Devuelve cuántos cerró. */
  async sweep(now = new Date()): Promise<number> {
    // Un día de margen por las zonas horarias; cada negocio afina con la suya.
    const floor = addDays(now.toISOString().slice(0, 10), -(DAYS_BACK + 1));
    const open = await this.ticketRepository.find({
      where: { status: In(OPEN), date: MoreThanOrEqual(floor) },
    });
    if (open.length === 0) return 0;

    const byBusiness = new Map<string, Ticket[]>();
    for (const t of open)
      byBusiness.set(t.businessId, [
        ...(byBusiness.get(t.businessId) ?? []),
        t,
      ]);

    let closed = 0;
    for (const [businessId, tickets] of byBusiness) {
      try {
        closed += await this.sweepBusiness(businessId, tickets, now);
      } catch (error) {
        this.logger.error(
          `No se pudieron cerrar los turnos abiertos del negocio ${businessId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return closed;
  }

  private async sweepBusiness(
    businessId: string,
    open: Ticket[],
    now: Date,
  ): Promise<number> {
    const business = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, code: true, timeZone: true },
    });
    const tz = business.timeZone;
    const today = todayIn(tz, now);
    const tickets = open.filter((t) => t.date >= addDays(today, -DAYS_BACK));
    if (tickets.length === 0) return 0;
    const settings = await this.settingsOf(businessId);

    // El atajo de casi todos los minutos: nada de ayer y aún no es hora.
    if (
      tickets.every((t) => t.date === today) &&
      now < earliestClosing(today, settings, tz)
    )
      return 0;

    const doctorIds = [
      ...new Set(
        tickets.flatMap((t) => (t.professionalId ? [t.professionalId] : [])),
      ),
    ];
    const days = [...new Set(tickets.map((t) => t.date))];
    const [professionals, appointments] = await Promise.all([
      doctorIds.length
        ? this.manager.find(Professional, {
            where: { id: In(doctorIds) },
            select: { id: true, shift: true },
          })
        : ([] as Professional[]),
      doctorIds.length
        ? this.manager.find(Appointment, {
            where: {
              businessId,
              professionalId: In(doctorIds),
              date: In(days),
              status: Not(AppointmentStatus.CANCELLED),
            },
            select: {
              id: true,
              professionalId: true,
              date: true,
              startsAt: true,
            },
          })
        : ([] as Appointment[]),
    ]);
    const usualShift = new Map(professionals.map((p) => [p.id, p.shift]));
    const times = new Map<string, string[]>();
    for (const a of appointments) {
      const key = `${a.date}|${a.professionalId}`;
      times.set(key, [
        ...(times.get(key) ?? []),
        wallClockOf(a.startsAt, tz).time,
      ]);
    }

    let closed = 0;
    for (const ticket of tickets) {
      const ofDay = times.get(`${ticket.date}|${ticket.professionalId}`) ?? [];
      const closing = closingTimeOf(
        ticket.date,
        {
          shiftOfDay: shiftFromTimes(ofDay, settings),
          usualShift: ticket.professionalId
            ? usualShift.get(ticket.professionalId)
            : null,
          lastAppointment: latestTime(ofDay),
        },
        settings,
        tz,
      );
      if (!ticketExpires(ticket, closing, now)) continue;
      if (await this.closeOne(ticket, now)) closed += 1;
    }
    if (closed > 0)
      this.logger.log(
        `Fin de jornada: ${closed} turno(s) cerrado(s) sin confirmar en ${business.code}.`,
      );
    return closed;
  }

  /** Un turno que falla no detiene a los demás. */
  private async closeOne(ticket: Ticket, now: Date): Promise<boolean> {
    try {
      const closed = await this.manager.transaction(async (m) => {
        // El candado del médico: en fila con sus llamados y cierres (SPEC-15).
        if (ticket.professionalId)
          await this.tickets.lockProfessional(m, ticket.professionalId);
        return this.tickets.closeAutomatically(
          m,
          ticket.id,
          now,
          CLOSED_BY_END_OF_DAY,
        );
      });
      // Después de confirmar: el consultorio de ese llamado queda libre (SPEC-18).
      if (closed && ticket.officeId)
        this.realtime.publish(ticket.businessId, {
          type: 'office.freed',
          officeId: ticket.officeId,
          seat: seatOf(ticket.officeId, ticket.professionalId),
        });
      return closed;
    } catch (error) {
      this.logger.error(
        `No se pudo cerrar el turno ${ticket.code} (${ticket.id})`,
        error instanceof Error ? error.stack : String(error),
      );
      return false;
    }
  }

  /** Ajustes ilegibles nunca detienen el barrido: los de partida. */
  private async settingsOf(businessId: string): Promise<
    ClosingSettings & {
      morningStart: string;
      afternoonStart: string;
    }
  > {
    try {
      return await this.settings.ofBusiness(businessId);
    } catch (error) {
      this.logger.warn(
        `Ajustes ilegibles del negocio ${businessId}; se usan los de partida: ${String(error)}`,
      );
      return INITIAL_SETTINGS;
    }
  }
}
