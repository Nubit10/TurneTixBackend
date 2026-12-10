/**
 * HISTORIAL (SPEC-27): cómo terminó cada cita y cuántos pacientes vio cada
 * médico cada día. Portado de `lib/turnos/historial.ts` y
 * `lib/turnos/historial-por-medico.ts`. Puro: sin base ni Nest.
 *
 * POR QUÉ SE CUENTA DESDE LOS TURNOS. Un médico que atendió 6 pacientes (3
 * citas suyas y 3 que le pasaron, o que llegaron sin cita) salía con "3
 * citados". La regla: cada TURNO vivo con médico es paciente de ESE médico;
 * cada CITA sin turno vivo es paciente de su médico. Así cada paciente cuenta
 * una vez y cuadra: citados = atendidos + ausentes + no llegaron + sin cerrar.
 */
import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';
import {
  type BusinessHours,
  shiftFromTimes,
} from '../../appointments/helpers/booking-shift';
import { Shift } from '../../professionals/interfaces/shift';
import { isAutoClosed, isEndOfDayClose } from '../../tickets/helpers/calls';
import { TicketStatus } from '../../tickets/interfaces/ticket-status';

export const HISTORY_STATUSES = [
  'NOT_ARRIVED',
  'UNCLOSED',
  'ATTENDED',
  'ABSENT',
] as const;

export type HistoryStatus = (typeof HISTORY_STATUSES)[number];

/** Un cierre automático que nadie corrigió: por "Siguiente" o fin de jornada. */
export type UnconfirmedClose = 'NEXT' | 'END_OF_DAY';

/** Lo que el historial mira de un turno. */
export interface HistoryTicket {
  id: string;
  appointmentId: string | null;
  professionalId: string | null;
  status: TicketStatus;
  date: string;
  arrivedAt: Date;
  /** HH:mm local de la llegada. */
  arrivalTime: string;
  autoClosed: boolean;
  closedBy: string | null;
}

/** Lo que el historial mira de una cita. */
export interface HistoryAppointment {
  id: string;
  date: string;
  /** HH:mm local. */
  time: string;
  status: AppointmentStatus;
  professionalId: string;
  previousProfessionalId: string | null;
}

const STATUS_BY_TICKET: Partial<Record<TicketStatus, HistoryStatus>> = {
  [TicketStatus.ATTENDED]: 'ATTENDED',
  [TicketStatus.ABSENT]: 'ABSENT',
};

/**
 * El turno vigente de cada cita: el MÁS RECIENTE que no se canceló. Una
 * llegada deshecha y vuelta a registrar no deja la cita "sin cerrar".
 */
export function currentTicketByAppointment<T extends HistoryTicket>(
  tickets: readonly T[],
): Map<string, T> {
  const current = new Map<string, T>();
  for (const ticket of tickets) {
    if (!ticket.appointmentId || ticket.status === TicketStatus.CANCELLED)
      continue;
    const other = current.get(ticket.appointmentId);
    if (!other || other.arrivedAt < ticket.arrivedAt)
      current.set(ticket.appointmentId, ticket);
  }
  return current;
}

/** Cómo terminó la cita: el turno manda (la cita sola no lo sabe). */
export function historyStatusOf(
  appointment: Pick<HistoryAppointment, 'status'>,
  ticket: Pick<HistoryTicket, 'status'> | undefined,
): HistoryStatus {
  const byTicket = ticket ? STATUS_BY_TICKET[ticket.status] : undefined;
  if (byTicket) return byTicket;
  if (appointment.status === AppointmentStatus.ATTENDED) return 'ATTENDED';
  return ticket || appointment.status === AppointmentStatus.ARRIVED
    ? 'UNCLOSED'
    : 'NOT_ARRIVED';
}

/** `null` si lo cerró alguien (o no está cerrado). */
export function unconfirmedCloseOf(
  ticket: Pick<HistoryTicket, 'status' | 'autoClosed' | 'closedBy'> | undefined,
): UnconfirmedClose | null {
  if (!ticket || !isAutoClosed(ticket)) return null;
  return isEndOfDayClose(ticket) ? 'END_OF_DAY' : 'NEXT';
}

// --- Médicos por día ---

export interface DayCounts {
  scheduled: number;
  attended: number;
  absent: number;
  notArrived: number;
  unclosed: number;
  /** Los que no eran suyos de origen: movidos de otro médico o sin cita. */
  moved: number;
}

export interface DoctorDay extends DayCounts {
  date: string;
  professionalId: string;
  shift: Shift | null;
  from: string;
  to: string;
}

const COUNTER: Record<HistoryStatus, keyof DayCounts> = {
  ATTENDED: 'attended',
  ABSENT: 'absent',
  NOT_ARRIVED: 'notArrived',
  UNCLOSED: 'unclosed',
};

interface Patient {
  date: string;
  professionalId: string;
  time: string;
  status: HistoryStatus;
  moved: boolean;
}

/** Una cita con el estado que ya se le calculó (la fila de la pestaña Citas). */
export interface RowForCount {
  appointmentId: string;
  date: string;
  time: string;
  professionalId: string;
  status: HistoryStatus;
  movedFrom: string | null;
}

function patientsOf(
  rows: readonly RowForCount[],
  tickets: readonly HistoryTicket[],
): Patient[] {
  const current = currentTicketByAppointment(tickets);
  const rowOf = new Map(rows.map((r) => [r.appointmentId, r]));
  const countable = tickets.filter(
    (t): t is HistoryTicket & { professionalId: string } =>
      t.professionalId !== null &&
      t.status !== TicketStatus.CANCELLED &&
      (!t.appointmentId || current.get(t.appointmentId) === t),
  );
  const withTicket = new Set(countable.map((t) => t.appointmentId));
  const fromTickets = countable.map((t): Patient => {
    const row = t.appointmentId ? rowOf.get(t.appointmentId) : undefined;
    return {
      date: t.date,
      professionalId: t.professionalId,
      time: row?.time ?? t.arrivalTime,
      status: STATUS_BY_TICKET[t.status] ?? 'UNCLOSED',
      moved:
        !row ||
        row.professionalId !== t.professionalId ||
        Boolean(row.movedFrom),
    };
  });
  const fromAppointments = rows
    .filter((r) => !withTicket.has(r.appointmentId))
    .map((r): Patient => ({
      date: r.date,
      professionalId: r.professionalId,
      time: r.time,
      status: r.status,
      moved: Boolean(r.movedFrom),
    }));
  return [...fromTickets, ...fromAppointments];
}

function summaryOf(group: Patient[], hours: BusinessHours): DoctorDay {
  const { date, professionalId } = group[0];
  const counts: DayCounts = {
    scheduled: group.length,
    attended: 0,
    absent: 0,
    notArrived: 0,
    unclosed: 0,
    moved: 0,
  };
  let from = group[0].time;
  let to = group[0].time;
  for (const patient of group) {
    counts[COUNTER[patient.status]] += 1;
    if (patient.moved) counts.moved += 1;
    if (patient.time < from) from = patient.time;
    if (patient.time > to) to = patient.time;
  }
  const shift = shiftFromTimes(
    group.map((p) => p.time),
    hours,
  );
  return { date, professionalId, shift, from, to, ...counts };
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Por cada día y médico: la jornada que hizo ESE día y cómo terminaron sus
 * pacientes. Lo más reciente arriba.
 */
export function doctorsByDay(
  rows: readonly RowForCount[],
  tickets: readonly HistoryTicket[],
  hours: BusinessHours,
): DoctorDay[] {
  const groups = new Map<string, Patient[]>();
  for (const patient of patientsOf(rows, tickets)) {
    const key = `${patient.date}|${patient.professionalId}`;
    const group = groups.get(key);
    if (group) group.push(patient);
    else groups.set(key, [patient]);
  }
  return [...groups.values()]
    .map((group) => summaryOf(group, hours))
    .sort(
      (a, b) =>
        compareText(b.date, a.date) ||
        compareText(a.professionalId, b.professionalId),
    );
}
