import type { Ticket } from '../entities/ticket.entity';

type TodayTicket = Pick<
  Ticket,
  | 'id'
  | 'status'
  | 'serviceId'
  | 'professionalId'
  | 'officeId'
  | 'arrivedAt'
  | 'firstCalledAt'
  | 'patientName'
>;

/** Un turno de `GET /tickets/today` (SPEC-45). Los campos, como en Reportes. */
export function toTodayRow(ticket: TodayTicket) {
  return {
    ticketId: ticket.id,
    status: ticket.status,
    serviceId: ticket.serviceId,
    professionalId: ticket.professionalId,
    officeId: ticket.officeId,
    arrivedAt: ticket.arrivedAt.toISOString(),
    firstCalledAt: ticket.firstCalledAt?.toISOString() ?? null,
    patient: ticket.patientName?.trim() || 'Sin nombre',
  };
}
