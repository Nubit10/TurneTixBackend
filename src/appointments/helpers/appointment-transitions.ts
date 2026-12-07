/**
 * Qué impide cancelar, reprogramar o cambiar de profesional una cita, según su
 * estado (`cita-transiciones.ts` y `cambio-de-profesional.ts`). Se pregunta dos
 * veces: antes de escribir y cuando la escritura condicionada no tocó nada,
 * para decir qué pasó en medio.
 */
import { AppointmentStatus } from '../interfaces/appointment-status';

type ByStatus = Partial<Record<AppointmentStatus, string>>;

export const CHANGED_MEANWHILE =
  'Otra persona acaba de cambiar esta cita. Vuelve a abrirla para ver cómo quedó.';

const CANNOT_CANCEL: ByStatus = {
  [AppointmentStatus.ARRIVED]:
    'El paciente ya registró su llegada; no se puede cancelar.',
  [AppointmentStatus.CANCELLED]: 'Esta cita ya estaba cancelada.',
  [AppointmentStatus.ATTENDED]:
    'Esta cita ya fue atendida; no se puede cancelar.',
};

const CANNOT_RESCHEDULE: ByStatus = {
  [AppointmentStatus.ARRIVED]:
    'Este paciente ya registró su llegada y su cita generó turno, así que no se puede mover. Agéndale una cita nueva.',
  [AppointmentStatus.CANCELLED]:
    'La cita fue cancelada; no se puede reprogramar.',
  [AppointmentStatus.ATTENDED]:
    'La cita ya fue atendida; no se puede reprogramar.',
};

export function whyNotCancel(status: AppointmentStatus): string | null {
  return CANNOT_CANCEL[status] ?? null;
}

export function whyNotReschedule(status: AppointmentStatus): string | null {
  return CANNOT_RESCHEDULE[status] ?? null;
}

/** El turno de la cita que llegó, cuando exista (módulo 6). */
export interface TicketToMove {
  waiting: boolean;
  calledBy: string | null;
}

/** Por qué no se puede pasar a otro profesional, o null. */
export function whyNotChangeProfessional(
  status: AppointmentStatus,
  ticket: TicketToMove | null,
): string | null {
  switch (status) {
    case AppointmentStatus.SCHEDULED:
      return null;
    case AppointmentStatus.ARRIVED:
      if (ticket?.waiting) return null;
      return ticket?.calledBy
        ? `Ya fue llamado por ${ticket.calledBy}; no se puede mover.`
        : 'Ya fue llamado; no se puede mover.';
    case AppointmentStatus.ATTENDED:
      return 'El paciente ya fue atendido; no se puede mover.';
    case AppointmentStatus.CANCELLED:
      return 'La cita está cancelada; no se puede mover.';
  }
}

export const MIN_CHANGE_REASON = 3;

/** Lo de la petición que no depende de lo guardado. */
export function changeRequestProblem(request: {
  current: string;
  target: string;
  reason: string;
}): string | null {
  if (request.target === request.current)
    return 'La cita ya es de ese profesional.';
  if (request.reason.trim().length < MIN_CHANGE_REASON)
    return 'Escribe el motivo del cambio de profesional.';
  return null;
}

/** El médico con que vino del reporte, aunque se haya movido después. */
export function reportProfessionalOf(appointment: {
  professionalId: string;
  reportProfessionalId: string | null;
}): string {
  return appointment.reportProfessionalId ?? appointment.professionalId;
}
