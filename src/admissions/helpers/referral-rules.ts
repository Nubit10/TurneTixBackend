/**
 * LAS REGLAS PURAS DE ENVIAR A UN CONSULTORIO (SPEC-41): a quién se puede
 * enviar, a qué médico y cuándo el médico está.
 */
import { ConflictException } from '@nestjs/common';
import { toMinutes } from '../../settings/helpers/shifts';
import { requireToday } from '../../tickets/helpers/calls';
import { TicketStatus } from '../../tickets/interfaces/ticket-status';

export const NOT_YOUR_OFFICE =
  'Ese consultorio no está entre los que tienes asignados.';
export const OFFICE_NOT_FOUND = 'El consultorio indicado no existe.';
export const OFFICE_IS_DESK =
  'Esa es una ventanilla de admisión, no un consultorio.';
export const NO_DOCTOR_TODAY = 'Hoy no hay médico en este consultorio.';
export const DOCTOR_NOT_THERE =
  'Ese médico no atiende hoy en ese consultorio. Actualiza tu pantalla.';
export const CHOOSE_DOCTOR =
  'En ese consultorio hay varios médicos hoy. Elige a cuál va.';
export const CALL_FIRST =
  'Esta persona todavía espera. Llámala antes de enviarla.';
export const WAS_ABSENT =
  'Esta persona quedó como "No se presentó". Regístrala otra vez para enviarla.';
export const WAS_CANCELLED = 'El registro de esta persona se anuló.';
export const DOCTOR_CALLED_HER = (doctor: string | null) =>
  `${doctor ?? 'El médico'} ya llamó a esta persona: no se puede cambiar el envío.`;
export const APPOINTMENT_GONE = (doctor: string) =>
  `Su cita con ${doctor} ya no está pendiente: la registraron, la movieron o la cancelaron. Vuelve a enviarla.`;
export const NEEDS_REGISTER =
  'Tu usuario no puede registrar personas. Pide que te activen "Registrar persona".';

/** Después de su última cita, un médico sin sesión se da por ido. */
const GRACE_MINUTES = 60;

/**
 * Si el médico está (o va a estar) hoy: entró con su PIN, o le quedan citas
 * (la última, hace no más de una hora). Horas "HH:MM" del negocio.
 */
export function doctorHere(input: {
  session: boolean;
  lastAppointment: string | null;
  now: string;
}): boolean {
  if (input.session) return true;
  return (
    input.lastAppointment !== null &&
    toMinutes(input.now) <= toMinutes(input.lastAppointment) + GRACE_MINUTES
  );
}

/**
 * El médico al que va (regla 11): el pedido; si no, el único; si hay varios,
 * el único que está aquí.
 */
export function pickDoctor<D extends { id: string; here: boolean }>(
  doctors: readonly D[],
  wanted?: string,
): { doctor: D } | { problem: string } {
  if (doctors.length === 0) return { problem: NO_DOCTOR_TODAY };
  if (wanted) {
    const doctor = doctors.find((d) => d.id === wanted);
    return doctor ? { doctor } : { problem: DOCTOR_NOT_THERE };
  }
  if (doctors.length === 1) return { doctor: doctors[0] };
  const here = doctors.filter((d) => d.here);
  return here.length === 1 ? { doctor: here[0] } : { problem: CHOOSE_DOCTOR };
}

/** Reglas 14 y 15: de hoy, y llamada o ya atendida. */
export function requireReferable(
  ticket: { status: TicketStatus; date: string },
  today: string,
): void {
  requireToday(ticket, today);
  if (ticket.status === TicketStatus.WAITING)
    throw new ConflictException(CALL_FIRST);
  if (ticket.status === TicketStatus.ABSENT)
    throw new ConflictException(WAS_ABSENT);
  if (ticket.status === TicketStatus.CANCELLED)
    throw new ConflictException(WAS_CANCELLED);
}
