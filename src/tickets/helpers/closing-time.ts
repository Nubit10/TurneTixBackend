/**
 * A qué hora se cierran solos los turnos que un médico dejó abiertos ese día
 * (SPEC-15 regla 20; monolito: `cierre-fin-de-jornada.ts`). La usan "volver a
 * llamar" (hasta esa hora) y el barrido de fin de jornada (SPEC-16).
 *
 * Nunca antes de tiempo: si tiene citas después del fin de su jornada, manda
 * la última cita más su franja. Nunca después del tope de los ajustes.
 * Puro: sin reloj ni base.
 */
import { instantOf } from '../../appointments/helpers/local-time';
import { Shift } from '../../professionals/interfaces/shift';
import { toMinutes } from '../../settings/helpers/shifts';

/** Lo que se lee de los ajustes del negocio (SPEC-07). */
export interface ClosingSettings {
  morningEnd: string;
  afternoonEnd: string;
  appointmentMinutes: number;
  morningCutoff: string;
  afternoonCutoff: string;
  closeGraceMinutes: number;
}

export interface DoctorDay {
  /** La que dicen sus citas vivas de ese día; `null` si no tiene. */
  shiftOfDay?: Shift | null;
  /** La de su ficha, para el día sin citas. */
  usualShift?: Shift | null;
  /** "HH:MM" de su última cita viva de ese día. */
  lastAppointment?: string | null;
}

export interface DoctorClosing {
  /** Desde cuándo se pueden cerrar sus turnos abiertos. */
  at: Date;
  /** Lo que nada pasa. */
  cutoff: Date;
  graceMinutes: number;
}

const MS_PER_MINUTE = 60_000;

/** La de sus citas; sin citas, la de su ficha; sin ninguna, la tarde. */
export function shiftThatCounts(doctor: DoctorDay): Shift {
  return doctor.shiftOfDay ?? doctor.usualShift ?? Shift.AFTERNOON;
}

export function closingTimeOf(
  date: string,
  doctor: DoctorDay,
  settings: ClosingSettings,
  timeZone: string,
): DoctorClosing {
  const shift = shiftThatCounts(doctor);
  const end = toMinutes(
    shift === Shift.MORNING ? settings.morningEnd : settings.afternoonEnd,
  );
  const shiftEnd = Number.isFinite(end)
    ? end
    : toMinutes(settings.afternoonEnd);
  const last = doctor.lastAppointment ? toMinutes(doctor.lastAppointment) : NaN;
  const lastEnd = Number.isFinite(last)
    ? last + settings.appointmentMinutes
    : 0;
  const midnight = instantOf(date, '00:00', timeZone).getTime();
  const calculated = new Date(
    midnight +
      (Math.max(shiftEnd, lastEnd) + settings.closeGraceMinutes) *
        MS_PER_MINUTE,
  );
  const cutoff = instantOf(
    date,
    shift === Shift.MORNING ? settings.morningCutoff : settings.afternoonCutoff,
    timeZone,
  );
  return {
    at: calculated <= cutoff ? calculated : cutoff,
    cutoff,
    graceMinutes: settings.closeGraceMinutes,
  };
}

/** La última hora "HH:MM" de una lista (con dos dígitos se ordena como texto). */
export function latestTime(times: readonly string[]): string | null {
  return times.reduce<string | null>(
    (late, time) => (late === null || time > late ? time : late),
    null,
  );
}

/**
 * Si el barrido ya puede cerrar ese turno (SPEC-16; monolito `venceElTurno`):
 * pasó su hora de cierre Y la gracia desde su último llamado, sin pasar del
 * tope.
 */
export function ticketExpires(
  ticket: { calledAt: Date | null },
  closing: DoctorClosing,
  now: Date,
): boolean {
  const afterCall = ticket.calledAt
    ? ticket.calledAt.getTime() + closing.graceMinutes * MS_PER_MINUTE
    : 0;
  const limit = Math.min(
    Math.max(closing.at.getTime(), afterCall),
    closing.cutoff.getTime(),
  );
  return now.getTime() >= limit;
}

/**
 * Lo más temprano que ese día se podría cerrar CUALQUIER turno: las citas y
 * los llamados solo retrasan el cierre (monolito `horaMasTempranaDeCierre`).
 */
export function earliestClosing(
  date: string,
  settings: ClosingSettings,
  timeZone: string,
): Date {
  const morning = closingTimeOf(
    date,
    { shiftOfDay: Shift.MORNING },
    settings,
    timeZone,
  ).at;
  const afternoon = closingTimeOf(
    date,
    { shiftOfDay: Shift.AFTERNOON },
    settings,
    timeZone,
  ).at;
  return morning <= afternoon ? morning : afternoon;
}
