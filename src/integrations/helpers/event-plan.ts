/**
 * Qué eventos produce un cambio de fila (lo que escribe el disparador de la
 * base). Puro: el servicio de eventos le suma nombres y claves.
 */
export type Row = Record<string, unknown>;

export interface Change {
  /** `appointments` o `tickets`. */
  source: string;
  /** `INSERT` o `UPDATE`. */
  op: string;
  before: Row | null;
  after: Row;
}

export interface PlannedEvent {
  type: string;
  /** Para `appointment.updated`: qué cambió. */
  changes?: string[];
}

export const EVENT_TYPES = [
  'appointment.created',
  'appointment.updated',
  'appointment.cancelled',
  'appointment.arrived',
  'ticket.created',
  'ticket.called',
  'ticket.attended',
  'ticket.absent',
  'ticket.cancelled',
] as const;

const MOVED_FIELDS: Array<[string, string]> = [
  ['startsAt', 'time'],
  ['date', 'date'],
  ['professionalId', 'professional'],
  ['serviceId', 'service'],
];

const text = (v: unknown) =>
  typeof v === 'string'
    ? v
    : typeof v === 'number'
      ? String(v)
      : JSON.stringify(v);

const same = (a: unknown, b: unknown) =>
  a === b ||
  (a != null && b != null && text(a) === text(b)) ||
  (typeof a === 'string' &&
    typeof b === 'string' &&
    Date.parse(a) === Date.parse(b));

export function planEvents(change: Change): PlannedEvent[] {
  const { before, after } = change;
  if (change.source === 'appointments')
    return planAppointment(change.op, before, after);
  if (change.source === 'tickets') return planTicket(change.op, before, after);
  return [];
}

function planAppointment(
  op: string,
  before: Row | null,
  after: Row,
): PlannedEvent[] {
  if (op === 'INSERT')
    return after.status === 'CANCELLED'
      ? []
      : [{ type: 'appointment.created' }];
  if (!before) return [];
  if (before.status !== after.status) {
    if (after.status === 'CANCELLED')
      return [{ type: 'appointment.cancelled' }];
    if (after.status === 'ARRIVED') return [{ type: 'appointment.arrived' }];
    if (before.status === 'CANCELLED' && after.status === 'SCHEDULED')
      return [{ type: 'appointment.created' }];
    return [];
  }
  const changes = MOVED_FIELDS.filter(
    ([field]) => !same(before[field], after[field]),
  )
    .map(([, name]) => name)
    .filter((name, i, all) => all.indexOf(name) === i);
  return changes.length ? [{ type: 'appointment.updated', changes }] : [];
}

const CLOSED: Record<string, string> = {
  ATTENDED: 'ticket.attended',
  ABSENT: 'ticket.absent',
  CANCELLED: 'ticket.cancelled',
};

function planTicket(
  op: string,
  before: Row | null,
  after: Row,
): PlannedEvent[] {
  if (op === 'INSERT') return [{ type: 'ticket.created' }];
  if (!before) return [];
  if (before.status !== after.status) {
    if (after.status === 'CALLED') return [{ type: 'ticket.called' }];
    const closed = CLOSED[String(after.status)];
    return closed ? [{ type: closed }] : [];
  }
  // Repetir el llamado: sigue CALLED pero cuenta una vez más.
  if (
    after.status === 'CALLED' &&
    Number(after.timesCalled ?? 0) > Number(before.timesCalled ?? 0)
  )
    return [{ type: 'ticket.called' }];
  return [];
}
