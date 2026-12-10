/**
 * La fila del médico (SPEC-13; monolito: `reglas-fila.ts`, `ordenAtencion`,
 * `siguienteCodigo`, `turno-vigente.ts`). Puro: lo usan la llegada, el
 * comprobante y, después, el llamado.
 */
import { TicketStatus } from '../interfaces/ticket-status';

export interface QueueSpot {
  code: string;
  arrivedAt: Date;
  queueKey: Date | null;
  appointmentAt: Date | null;
}

/** Llegó DESPUÉS de la hora de su cita, sin tolerancia. */
export function arrivedLate(appointmentAt: Date, arrivedAt: Date): boolean {
  return arrivedAt.getTime() > appointmentAt.getTime();
}

/** La clave con que cuenta en la fila: la guardada o, sin ella, la llegada. */
export function effectiveKey(
  spot: Pick<QueueSpot, 'queueKey' | 'arrivedAt'>,
): number {
  return (spot.queueKey ?? spot.arrivedAt).getTime();
}

/**
 * Perdió su cita: al puntual se le guarda la hora EXACTA de la cita, al
 * tardío una posterior. Sin clave o sin cita no hay tardanza.
 */
export function missedAppointment(
  spot: Pick<QueueSpot, 'queueKey' | 'appointmentAt'>,
): boolean {
  if (!spot.queueKey || !spot.appointmentAt) return false;
  return spot.queueKey.getTime() > spot.appointmentAt.getTime();
}

/**
 * El puesto del turno que nace con esta llegada.
 *
 * A tiempo: la hora de su cita. Tarde: 1 ms después del mayor entre su
 * llegada y el último tardío que espera; nunca desplaza a otro tardío.
 */
export function queueKeyOnArrival(input: {
  appointmentAt: Date | null;
  arrivedAt: Date;
  /** Los `WAITING` de hoy de ese médico. */
  waiting: readonly Pick<
    QueueSpot,
    'queueKey' | 'appointmentAt' | 'arrivedAt'
  >[];
}): Date | null {
  const { appointmentAt, arrivedAt, waiting } = input;
  if (!appointmentAt) return null;
  if (!arrivedLate(appointmentAt, arrivedAt)) return appointmentAt;
  const late = waiting.filter(missedAppointment).map(effectiveKey);
  return new Date(Math.max(arrivedAt.getTime(), ...late) + 1);
}

/**
 * Orden de atención: los puntuales antes que los tardíos; dentro de cada
 * grupo por clave; a igual clave, por código (numérico: estable).
 */
export function ticketOrder(a: QueueSpot, b: QueueSpot): number {
  return (
    Number(missedAppointment(a)) - Number(missedAppointment(b)) ||
    effectiveKey(a) - effectiveKey(b) ||
    a.code.localeCompare(b.code, 'es', { numeric: true })
  );
}

/** Cuántos de la fila van antes que este (él no cuenta). */
export function ahead<T extends QueueSpot & { id: string }>(
  queue: readonly T[],
  ticket: T,
): number {
  return queue.filter((t) => t.id !== ticket.id && ticketOrder(t, ticket) < 0)
    .length;
}

/**
 * El siguiente código del prefijo ese día: el MAYOR usado + 1 (no contar: si
 * faltara uno, contar repetiría otro). Al menos 3 cifras.
 */
export function nextCode(prefix: string, used: readonly string[]): string {
  const start = `${prefix}-`;
  const highest = used
    .filter((code) => code.startsWith(start))
    .reduce(
      (max, code) => Math.max(max, Number(code.slice(start.length)) || 0),
      0,
    );
  return `${start}${String(highest + 1).padStart(3, '0')}`;
}

/**
 * El turno que vale para cada cita: el más reciente que no se canceló; si
 * todos se cancelaron, el más reciente. `tickets` del MÁS RECIENTE al más
 * antiguo.
 */
export function currentTicketOf<
  T extends { appointmentId: string | null; status: TicketStatus },
>(tickets: Iterable<T>): Map<string, T> {
  const current = new Map<string, T>();
  for (const ticket of tickets) {
    if (!ticket.appointmentId) continue;
    const kept = current.get(ticket.appointmentId);
    if (
      !kept ||
      (kept.status === TicketStatus.CANCELLED &&
        ticket.status !== TicketStatus.CANCELLED)
    )
      current.set(ticket.appointmentId, ticket);
  }
  return current;
}
