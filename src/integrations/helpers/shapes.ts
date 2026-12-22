import { wallClockOf } from '../../appointments/helpers/local-time';

/**
 * Lo que sale hacia el sistema externo: citas y turnos SIN datos del paciente
 * (D5, regla 12). El cruce es por `externalId`, que el otro sistema conoce.
 */
export interface Ref {
  id: string;
  key: string | null;
  name: string;
}

export const refOf = (
  x:
    | { id: string; externalKey?: string | null; name: string }
    | null
    | undefined,
): Ref | null =>
  x ? { id: x.id, key: x.externalKey ?? null, name: x.name } : null;

const iso = (d: Date | string | null | undefined) =>
  d == null ? null : new Date(d).toISOString();

export interface AppointmentLike {
  id: string;
  externalId: string | null;
  date: string;
  startsAt: Date | string;
  status: string;
  origin: string;
  procedure?: string | null;
  cups?: string | null;
  rescheduleCount?: number;
  cancelReason?: string | null;
}

export function appointmentShape(
  a: AppointmentLike,
  timeZone: string,
  professional: Ref | null,
  service: Ref | null,
) {
  return {
    id: a.id,
    externalId: a.externalId,
    date: a.date,
    time: wallClockOf(new Date(a.startsAt), timeZone).time,
    startsAt: iso(a.startsAt),
    status: a.status,
    origin: a.origin,
    procedure: a.procedure ?? null,
    cups: a.cups ?? null,
    professional,
    service,
  };
}

export interface TicketLike {
  id: string;
  status: string;
  date: string;
  arrivedAt: Date | string | null;
  calledAt: Date | string | null;
  firstCalledAt?: Date | string | null;
  servedAt?: Date | string | null;
  closedAt?: Date | string | null;
  closedBy?: string | null;
  autoClosed?: boolean;
  timesCalled?: number;
}

export function ticketShape(
  t: TicketLike,
  refs: {
    service: Ref | null;
    professional: Ref | null;
    office: Ref | null;
    appointmentExternalId: string | null;
  },
) {
  return {
    id: t.id,
    // SPEC-42: cómo identificar el turno. El nombre nunca sale (D5).
    ticketId: t.id,
    status: t.status,
    date: t.date,
    service: refs.service,
    professional: refs.professional,
    office: refs.office,
    appointmentExternalId: refs.appointmentExternalId,
    arrivedAt: iso(t.arrivedAt),
    calledAt: iso(t.calledAt),
    firstCalledAt: iso(t.firstCalledAt),
    servedAt: iso(t.servedAt),
    closedAt: iso(t.closedAt),
    timesCalled: t.timesCalled ?? 0,
    autoClosed: t.autoClosed ?? false,
  };
}

/** Quién cerró: nunca el id de una persona; sí si fue el sistema. */
export const closedByOf = (closedBy: string | null | undefined) =>
  closedBy?.startsWith('system:') ? closedBy : closedBy ? 'staff' : null;
