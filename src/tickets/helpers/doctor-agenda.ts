/**
 * La agenda del día del médico, en el orden de lo que puede hacer (SPEC-15
 * regla 2; monolito: `agenda-profesional.ts`): en atención, en espera (por su
 * puesto real), sin respuesta, atendidos y los que no han llegado. Pura.
 */
import { TicketStatus } from '../interfaces/ticket-status';
import { canRecall, isAutoClosed, recallEndedAt, RecallWindow } from './calls';
import { QueueSpot, ticketOrder } from './queue';

export type AgendaGroup =
  'IN_SERVICE' | 'WAITING' | 'NO_ANSWER' | 'ATTENDED' | 'NOT_ARRIVED';

export const GROUP_ORDER: readonly AgendaGroup[] = [
  'IN_SERVICE',
  'WAITING',
  'NO_ANSWER',
  'ATTENDED',
  'NOT_ARRIVED',
];

type AgendaTicket = QueueSpot & {
  id: string;
  status: TicketStatus;
  date: string;
  autoClosed: boolean;
  closedBy: string | null;
  timesCalled: number;
};

/** El cerrado al pasar al siguiente no fue atendido: no respondió. */
export function groupOf(
  ticket: Pick<AgendaTicket, 'status' | 'autoClosed'> | null,
): AgendaGroup {
  if (!ticket) return 'NOT_ARRIVED';
  switch (ticket.status) {
    case TicketStatus.CALLED:
    case TicketStatus.IN_SERVICE:
      return 'IN_SERVICE';
    case TicketStatus.WAITING:
      return 'WAITING';
    case TicketStatus.ATTENDED:
      return isAutoClosed(ticket) ? 'NO_ANSWER' : 'ATTENDED';
    default:
      return 'NO_ANSWER';
  }
}

export interface AgendaRow<A, T extends AgendaTicket> {
  appointment: A & { startsAt: Date };
  ticket: T | null;
}

export interface AgendaEntry<A, T extends AgendaTicket> extends AgendaRow<
  A,
  T
> {
  group: AgendaGroup;
  queuePosition: number | null;
  recoverable: boolean;
  recallEndedAt: string | null;
}

export function buildAgenda<A, T extends AgendaTicket>(
  rows: readonly AgendaRow<A, T>[],
  window: RecallWindow,
): AgendaEntry<A, T>[] {
  const waiting = rows
    .flatMap(({ ticket }) =>
      ticket?.status === TicketStatus.WAITING ? [ticket] : [],
    )
    .sort(ticketOrder);
  const positions = new Map(waiting.map((t, i) => [t.id, i + 1]));
  return rows
    .map((row) => ({
      ...row,
      group: groupOf(row.ticket),
      queuePosition: (row.ticket && positions.get(row.ticket.id)) ?? null,
      recoverable: Boolean(row.ticket && canRecall(row.ticket, window)),
      recallEndedAt: row.ticket ? recallEndedAt(row.ticket, window) : null,
    }))
    .sort(
      (a, b) =>
        GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
        (a.queuePosition ?? 0) - (b.queuePosition ?? 0) ||
        a.appointment.startsAt.getTime() - b.appointment.startsAt.getTime(),
    );
}
