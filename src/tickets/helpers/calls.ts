/**
 * Las reglas del consultorio sobre un turno (SPEC-15; monolito:
 * `reglas-llamado`, `reglas-cierre`, `reglas-recuperacion`,
 * `reglas-confirmacion-cierre`, `llamado-de-la-fila`). Puras: el servicio las
 * pregunta antes de escribir y otra vez si el UPDATE condicionado no tocó
 * filas (otro camino cambió el turno en medio). La respuesta tiene que ser la
 * misma las dos veces.
 *
 * "YA APLICADA" Y NO UN ERROR: con la red lenta la respuesta se pierde aunque
 * el servidor lo hizo; el médico vuelve a pulsar. Si el turno ya está como se
 * pide, es éxito.
 */
import { patientRef, patientRefStart } from './ticket-order';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { TicketStatus } from '../interfaces/ticket-status';
import { missedAppointment, QueueSpot } from './queue';

/** Lo que va en `closedBy` en el cierre de fin de jornada (SPEC-16). */
export const CLOSED_BY_END_OF_DAY = 'system:end-of-day';

export const STALE_SCREEN =
  'Esta pantalla está desactualizada. Recarga la página (tecla F5) y vuelve a intentarlo.';

export const PREVIOUS_DAY =
  'Este turno es de un día anterior y ya quedó registrado; no se puede cambiar.';

export const NOT_IN_YOUR_AGENDA = 'Ese paciente no está en tu agenda.';

/** Los estados con alguien delante del médico. */
export const OPEN: readonly TicketStatus[] = [
  TicketStatus.CALLED,
  TicketStatus.IN_SERVICE,
];

export type CloseStatus = TicketStatus.ATTENDED | TicketStatus.ABSENT;

export type Outcome = 'apply' | 'already';
export type CloseOutcome = Outcome | 'correct';

export type RecallOrigin = 'ABSENT' | 'AUTO_CLOSED' | 'ATTENDED_MANUAL';

interface TicketState {
  /** Para nombrar a la persona en los mensajes. */
  patientName?: string | null;
  status: TicketStatus;
  date: string;
  autoClosed: boolean;
  closedBy: string | null;
  timesCalled: number;
}

export function isOpen(ticket: Pick<TicketState, 'status'>): boolean {
  return OPEN.includes(ticket.status);
}

/** Solo el ATTENDED que puso "siguiente" o el fin de jornada. */
export function isAutoClosed(
  ticket: Pick<TicketState, 'status' | 'autoClosed'>,
): boolean {
  return ticket.status === TicketStatus.ATTENDED && ticket.autoClosed;
}

export function isEndOfDayClose(
  ticket: Pick<TicketState, 'status' | 'autoClosed' | 'closedBy'>,
): boolean {
  return isAutoClosed(ticket) && ticket.closedBy === CLOSED_BY_END_OF_DAY;
}

const CLOSE_NAME: Partial<Record<TicketStatus, string>> = {
  [TicketStatus.ATTENDED]: 'atendido',
  [TicketStatus.ABSENT]: 'ausente',
  [TicketStatus.CANCELLED]: 'cancelado',
};

function howClosed(ticket: TicketState): string {
  const name = CLOSE_NAME[ticket.status] ?? ticket.status.toLowerCase();
  if (!ticket.autoClosed) return name;
  const why = isEndOfDayClose(ticket)
    ? 'al terminar la jornada'
    : 'al llamar al siguiente';
  return `${name} automáticamente ${why}`;
}

/** Un turno de un día anterior queda como lo dejó su cierre. */
export function requireToday(ticket: Pick<TicketState, 'date'>, today: string) {
  if (ticket.date < today) throw new BadRequestException(PREVIOUS_DAY);
}

function requireCalled(ticket: TicketState) {
  if (ticket.status === TicketStatus.WAITING)
    throw new BadRequestException(
      `Todavía no has llamado a ${patientRef(ticket)}.`,
    );
}

/**
 * "Atendido" / "No se presentó". Lo marcado a mano manda sobre el cierre
 * automático, sea cual sea el pedido; un cierre a mano en otro estado es 409.
 */
export function decideClose(
  ticket: TicketState,
  wanted: CloseStatus,
  today: string,
): CloseOutcome {
  requireToday(ticket, today);
  requireCalled(ticket);
  if (isOpen(ticket)) return 'apply';
  if (isAutoClosed(ticket)) return 'correct';
  if (ticket.status === wanted) return 'already';
  throw new ConflictException(
    `La atención de ${patientRef(ticket)} ya se cerró como ${howClosed(ticket)}; no se puede marcar como ${CLOSE_NAME[wanted]}.`,
  );
}

/**
 * Repetir. `seen` es el conteo que veía la pantalla: si el servidor va por
 * otro, la repetición ya se hizo (respuesta perdida).
 */
export function decideRepeat(
  ticket: TicketState,
  seen: number | undefined,
  today: string,
): Outcome {
  requireToday(ticket, today);
  requireCalled(ticket);
  if (!isOpen(ticket))
    throw new ConflictException(
      `La atención de ${patientRef(ticket)} ya se cerró; no se puede volver a llamar.`,
    );
  return seen !== undefined && ticket.timesCalled !== seen
    ? 'already'
    : 'apply';
}

/** De qué cierre se recuperaría, o `null` si no es recuperable. */
export function recallOriginOf(
  ticket: Pick<TicketState, 'status' | 'autoClosed'>,
): RecallOrigin | null {
  if (ticket.status === TicketStatus.ABSENT) return 'ABSENT';
  if (ticket.status === TicketStatus.ATTENDED)
    return ticket.autoClosed ? 'AUTO_CLOSED' : 'ATTENDED_MANUAL';
  return null;
}

/** El momento del intento: "HH:MM" de ahora y de su hora de cierre, en la zona del negocio. */
export interface RecallWindow {
  today: string;
  now: string;
  closing: string;
}

/** Hasta el minuto del cierre, inclusive. */
export function withinWindow(window: Pick<RecallWindow, 'now' | 'closing'>) {
  return window.now <= window.closing;
}

function recoverableToday(ticket: TicketState, window: RecallWindow) {
  return recallOriginOf(ticket) !== null && ticket.date === window.today;
}

/** Lo que usa la agenda para ofrecer "Volver a llamar". */
export function canRecall(ticket: TicketState, window: RecallWindow) {
  return recoverableToday(ticket, window) && withinWindow(window);
}

/** La hora en que terminó el plazo, si es lo ÚNICO que lo impide. */
export function recallEndedAt(
  ticket: TicketState,
  window: RecallWindow,
): string | null {
  return recoverableToday(ticket, window) && !withinWindow(window)
    ? window.closing
    : null;
}

const RECALL_REJECTION: Partial<Record<TicketStatus, string>> = {
  [TicketStatus.WAITING]:
    'sigue en la fila de espera: lo llamas con "Llamar siguiente" cuando le toque, sin saltarte a nadie.',
  [TicketStatus.CANCELLED]:
    'tiene el turno cancelado, así que no se puede volver a llamar.',
};

/** Volver a llamar, o `already` si ya está abierto (doble clic). */
export function decideRecall(
  ticket: TicketState,
  window: RecallWindow,
): Outcome {
  if (ticket.date !== window.today)
    throw new BadRequestException(
      'Solo se puede volver a llamar a un paciente de hoy.',
    );
  if (isOpen(ticket)) return 'already';
  if (recallOriginOf(ticket) === null)
    throw new BadRequestException(
      `${patientRefStart(ticket)} ${RECALL_REJECTION[ticket.status] ?? 'no se puede volver a llamar.'}`,
    );
  if (!withinWindow(window))
    throw new BadRequestException(
      `El plazo para volver a llamar terminó a las ${window.closing}: la atención de ${patientRef(ticket)} queda cerrada.`,
    );
  return 'apply';
}

/** Confirmar un "sin confirmar": solo sobre un cierre automático de hoy. */
export function decideCloseConfirmation(
  ticket: TicketState,
  wanted: CloseStatus,
  today: string,
): 'correct' | 'already' {
  requireToday(ticket, today);
  if (isAutoClosed(ticket)) return 'correct';
  if (ticket.status === wanted) return 'already';
  throw new ConflictException(
    `${patientRefStart(ticket)} ya no está pendiente de confirmar. Actualiza tu pantalla.`,
  );
}

/** El cierre de un turno abierto. */
export function closeData(
  status: CloseStatus,
  closedBy: string | null,
  autoClosed: boolean,
  at: Date,
) {
  return {
    status,
    closedAt: at,
    closedBy,
    autoClosed,
    ...(status === TicketStatus.ATTENDED ? { servedAt: at } : {}),
  };
}

/**
 * Corregir un cierre automático: `closedAt` NO cambia (terminó cuando se
 * llamó al siguiente). Al ausente se le quita la hora de atención.
 */
export function correctionData(status: CloseStatus, closedBy: string | null) {
  return {
    status,
    closedBy,
    autoClosed: false,
    ...(status === TicketStatus.ABSENT ? { servedAt: null } : {}),
  };
}

/** El turno reabierto: el primer llamado no se toca; el cierre que tenía queda de rastro. */
export function recallData(
  ticket: Pick<
    TicketState,
    'status' | 'autoClosed' | 'timesCalled' | 'closedBy'
  > & { closedAt: Date | null; firstCalledAt: Date | null },
  call: { officeId: string; calledBy: string; at: Date },
) {
  return {
    status: TicketStatus.CALLED,
    officeId: call.officeId,
    calledBy: call.calledBy,
    calledAt: call.at,
    firstCalledAt: ticket.firstCalledAt ?? call.at,
    timesCalled: ticket.timesCalled + 1,
    closedAt: null,
    closedBy: null,
    autoClosed: false,
    servedAt: null,
    recallOrigin: recallOriginOf(ticket),
    previousClosedAt: ticket.closedAt,
    previousClosedBy: ticket.closedBy,
    recalledAt: call.at,
  };
}

// --- Llamar fuera de orden o antes de hora (`llamado-de-la-fila.ts`) ---

/** A cuántos de la fila (en orden) se salta quien llama a `ticketId`. */
export function skipped(
  queue: readonly { id: string }[],
  ticketId: string,
): number {
  return Math.max(
    0,
    queue.findIndex((t) => t.id === ticketId),
  );
}

/** Lo que la pantalla necesita para preguntar "¿Seguro?". */
export interface CallConfirmation {
  ticketId: string;
  patientName: string | null;
  appointmentTime: string;
  beforeTime: boolean;
  /** Sus citas de hoy anteriores a la de este paciente que siguen sin llegar. */
  appointmentsBefore: number;
  late: boolean;
  /** Si llegó tarde: los que llegaron a tiempo y siguen esperando. */
  onTimeAhead: number;
}

type CallCandidate = QueueSpot & {
  id: string;
  patientName: string | null;
};

/**
 * La pregunta antes de llamar, o `null` si se llama directo (ya es su hora,
 * no tiene cita, o el médico confirmó para ESTE paciente).
 */
export function callConfirmation(input: {
  ticket: CallCandidate;
  queue: readonly (QueueSpot & { id: string })[];
  /** Las horas de sus citas de hoy que siguen `SCHEDULED`. */
  scheduledToday: readonly Date[];
  now: Date;
  confirmedFor?: string;
  appointmentTime: string;
}): CallConfirmation | null {
  const { ticket } = input;
  if (input.confirmedFor === ticket.id || !ticket.appointmentAt) return null;
  const at = ticket.appointmentAt.getTime();
  const beforeTime = at > input.now.getTime();
  const late = missedAppointment(ticket);
  const onTimeAhead = late
    ? input.queue.filter((t) => t.id !== ticket.id && !missedAppointment(t))
        .length
    : 0;
  if (!beforeTime && onTimeAhead === 0) return null;
  return {
    ticketId: ticket.id,
    patientName: ticket.patientName,
    appointmentTime: input.appointmentTime,
    beforeTime,
    appointmentsBefore: beforeTime
      ? input.scheduledToday.filter((d) => d.getTime() < at).length
      : 0,
    late,
    onTimeAhead,
  };
}

export function confirmationMessage(confirmation: CallConfirmation): string {
  if (confirmation.beforeTime)
    return 'Aún no es la hora de la cita de este paciente. Confirma si quieres llamarlo igual.';
  const n = confirmation.onTimeAhead;
  const waiting =
    n === 1
      ? 'hay 1 paciente que llegó a tiempo esperando'
      : `hay ${n} pacientes que llegaron a tiempo esperando`;
  return `Este paciente llegó tarde y ${waiting}. ¿Llamarlo de todas formas?`;
}
