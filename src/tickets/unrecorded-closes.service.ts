import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { todayIn } from '../appointments/helpers/local-time';
import { Business } from '../businesses/entities/business.entity';
import { Office } from '../offices/entities/office.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Ticket } from './entities/ticket.entity';
import {
  missesItsClose,
  type ReportedClose,
  type UnrecordedClose,
  UnrecordedCloses,
} from './helpers/unrecorded-closes';

/** El médico que reporta, como lo deja su sesión. */
export interface Reporter {
  businessId: string;
  professionalId: string;
  name: string;
}

/**
 * Los cierres del consultorio sin red que no llegaron (SPEC-17, reglas
 * 15–20). En memoria de un solo proceso (D1): un reinicio borra los avisos.
 */
@Injectable()
export class UnrecordedClosesService {
  private readonly logger = new Logger('Turnos');
  private readonly registry = new UnrecordedCloses();

  constructor(
    @InjectRepository(Ticket)
    private readonly ticketRepository: Repository<Ticket>,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /**
   * Lo que manda "Siguiente", ANTES de llamar. Nunca frena al médico: si
   * anotar falla, queda en el log y el llamado sigue.
   */
  async report(doctor: Reporter, reported: ReportedClose[]): Promise<void> {
    if (reported.length === 0) return;
    try {
      const today = await this.todayOf(doctor.businessId);
      const tickets = await this.ticketRepository.find({
        where: {
          id: In(reported.map((r) => r.ticketId)),
          businessId: doctor.businessId,
          professionalId: doctor.professionalId,
          date: today,
        },
      });
      const byId = new Map(tickets.map((t) => [t.id, t]));
      const officeNames = await this.officeNames(tickets);
      const now = Date.now();
      for (const close of reported) {
        const ticket = byId.get(close.ticketId);
        if (!ticket || !missesItsClose(ticket)) continue;
        this.registry.note(
          {
            ...close,
            businessId: doctor.businessId,
            professionalId: doctor.professionalId,
            patientName: ticket.patientName?.trim() || null,
            professional: doctor.name,
            office: ticket.officeId
              ? (officeNames.get(ticket.officeId) ?? null)
              : null,
            day: today,
          },
          now,
        );
      }
      await this.auditDue(doctor.businessId, today);
    } catch (error) {
      this.logger.error(
        'No se pudieron anotar los cierres pendientes del consultorio',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** El cierre del médico por fin entró. */
  resolve(ticketId: string) {
    this.registry.resolve(ticketId);
  }

  async notices(businessId: string) {
    const today = await this.todayOf(businessId);
    await this.auditDue(businessId, today);
    return {
      notices: this.registry
        .notices(businessId, today, Date.now())
        .map(toNotice),
    };
  }

  dismiss(businessId: string, ticketId: string) {
    return { dismissed: this.registry.dismiss(businessId, ticketId) };
  }

  /** Apunta una sola vez los que acaban de pasar los 10 minutos. */
  private async auditDue(businessId: string, today: string) {
    for (const close of this.registry.toAudit(businessId, today, Date.now()))
      await this.securityEvents.record({
        businessId,
        type: EVENTS.CIERRE_SIN_REGISTRAR,
        success: false,
        identifier: close.ticketId,
        detail: {
          turnoId: close.ticketId,
          tipo: close.type,
          encoladoEn: close.queuedAt,
          profesionalId: close.professionalId,
          medico: close.professional,
          consultorio: close.office,
        },
      });
  }

  private async todayOf(businessId: string) {
    const { timeZone } = await this.ticketRepository.manager.findOneOrFail(
      Business,
      { where: { id: businessId }, select: { id: true, timeZone: true } },
    );
    return todayIn(timeZone);
  }

  private async officeNames(tickets: Ticket[]) {
    const ids = [
      ...new Set(tickets.flatMap((t) => (t.officeId ? [t.officeId] : []))),
    ];
    if (ids.length === 0) return new Map<string, string>();
    const offices = await this.ticketRepository.manager.find(Office, {
      where: { id: In(ids) },
      select: { id: true, name: true },
    });
    return new Map(offices.map((o) => [o.id, o.name]));
  }
}

/** SPEC-42: con el nombre, que es como se reconoce; sin documento. */
function toNotice(close: UnrecordedClose) {
  return {
    ticketId: close.ticketId,
    patientName: close.patientName ?? null,
    type: close.type,
    queuedAt: close.queuedAt,
    professional: close.professional,
    office: close.office,
  };
}
