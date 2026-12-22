/**
 * CIERRES QUE NO LLEGARON: el aviso al personal (SPEC-17; monolito:
 * `cierres-sin-registrar.ts`).
 *
 * El consultorio sin red guarda "Atendido" / "No se presentó" en una cola del
 * navegador y los reintenta solos. Si uno no entra nunca, el turno queda con
 * el cierre automático y nadie se entera. Por eso "Siguiente" cuenta qué
 * cierres tiene pendientes; si a los 10 minutos siguen sin entrar, se avisa.
 *
 * En memoria del proceso, sin tabla (D1): es un aviso operativo del día, no un
 * registro clínico. Un reinicio lo borra. Puro: el tiempo se inyecta.
 */
import { TicketStatus } from '../interfaces/ticket-status';

export const MINUTES_TO_NOTIFY = 10;
/** Tope del reporte de "Siguiente": la cola real de un médico no se acerca. */
export const MAX_PENDING_CLOSES = 50;

export type PendingCloseType = 'attended' | 'absent';

/** Lo que el navegador dice tener pendiente. No se cree: se cruza con la base. */
export interface ReportedClose {
  ticketId: string;
  type: PendingCloseType;
  queuedAt: string;
}

/** Con el nombre (SPEC-42: es como se reconoce), nunca el documento. */
export interface UnrecordedClose extends ReportedClose {
  businessId: string;
  professionalId: string;
  patientName?: string | null;
  professional: string;
  office: string | null;
  /** Día del turno (del negocio), para olvidar lo de días anteriores. */
  day: string;
}

interface Entry {
  close: UnrecordedClose;
  /** Desde cuándo cuenta la espera (ms). */
  since: number;
  audited: boolean;
}

const MS_TO_NOTIFY = MINUTES_TO_NOTIFY * 60_000;

/** Le falta el cierre del médico: sigue abierto, o lo cerró solo un llamado o el barrido. */
export function missesItsClose(ticket: {
  status: TicketStatus;
  autoClosed: boolean;
}): boolean {
  if (
    ticket.status === TicketStatus.CALLED ||
    ticket.status === TicketStatus.IN_SERVICE
  )
    return true;
  return ticket.status === TicketStatus.ATTENDED && ticket.autoClosed;
}

/** La hora del navegador no se cree si es inválida o del futuro. */
export function believableMoment(queuedAt: string, now: number): number {
  const moment = Date.parse(queuedAt);
  return Number.isNaN(moment) || moment > now ? now : moment;
}

export class UnrecordedCloses {
  private readonly entries = new Map<string, Entry>();

  /** Uno por turno: el primer reporte manda, los siguientes no lo mueven. */
  note(close: UnrecordedClose, now: number) {
    if (this.entries.has(close.ticketId)) return;
    this.entries.set(close.ticketId, {
      close,
      since: believableMoment(close.queuedAt, now),
      audited: false,
    });
  }

  /** El cierre del médico por fin entró. */
  resolve(ticketId: string) {
    this.entries.delete(ticketId);
  }

  /** El personal ya lo revisó. Solo los de su negocio. */
  dismiss(businessId: string, ticketId: string): boolean {
    const entry = this.entries.get(ticketId);
    if (!entry || entry.close.businessId !== businessId) return false;
    return this.entries.delete(ticketId);
  }

  /** Los de ese negocio con más de 10 min sin entrar, del más viejo al más nuevo. */
  notices(businessId: string, today: string, now: number): UnrecordedClose[] {
    return this.due(businessId, today, now).map((e) => e.close);
  }

  /** Los que acaban de vencer y aún no se apuntaron; quedan marcados. */
  toAudit(businessId: string, today: string, now: number): UnrecordedClose[] {
    const fresh = this.due(businessId, today, now).filter((e) => !e.audited);
    fresh.forEach((e) => (e.audited = true));
    return fresh.map((e) => e.close);
  }

  private due(businessId: string, today: string, now: number): Entry[] {
    const mine = [...this.entries.values()].filter(
      (e) => e.close.businessId === businessId,
    );
    for (const e of mine)
      if (e.close.day !== today) this.entries.delete(e.close.ticketId);
    return mine
      .filter((e) => e.close.day === today && now - e.since >= MS_TO_NOTIFY)
      .sort((a, b) => a.since - b.since);
  }
}
