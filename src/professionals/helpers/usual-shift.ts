/**
 * La jornada HABITUAL que se deduce de las citas (`lib/citas/jornadas.ts`).
 * Cada día con pacientes dice su jornada; gana la que más días se repite.
 * Puro.
 */
import {
  BusinessHours,
  shiftFromTimes,
} from '../../appointments/helpers/booking-shift';
import { addDays, daysBetween } from '../../appointments/helpers/local-time';
import { Shift } from '../interfaces/shift';

export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 366;

/** Empate → día completo (el que hace tantas mañanas como tardes). */
export function mostRepeated(counts: ReadonlyMap<Shift, number>): Shift | null {
  let winner: Shift | null = null;
  let max = 0;
  for (const [shift, times] of counts) {
    if (times > max) {
      winner = shift;
      max = times;
    } else if (times === max && shift !== winner) {
      winner = Shift.FULL_DAY;
    }
  }
  return winner;
}

/** De las horas de cada día (día → ["07:00", …]) a la habitual, o null. */
export function usualShift(
  timesByDay: ReadonlyMap<string, readonly string[]>,
  hours: BusinessHours,
): Shift | null {
  const counts = new Map<Shift, number>();
  for (const times of timesByDay.values()) {
    const ofDay = shiftFromTimes(times, hours);
    if (ofDay) counts.set(ofDay, (counts.get(ofDay) ?? 0) + 1);
  }
  return mostRepeated(counts);
}

/** Los días del periodo pedido; sin periodo, los últimos 30 hasta hoy. */
export function periodDays(
  request: { from?: string; to?: string },
  today: string,
): { days: string[] } | { problem: string } {
  const { from, to } = request;
  if (Boolean(from) !== Boolean(to))
    return { problem: 'Indica las dos fechas del periodo, o ninguna.' };
  if (!from || !to)
    return { days: daysBetween(addDays(today, -(DEFAULT_DAYS - 1)), today) };
  if (to < from)
    return { problem: 'El periodo tiene que terminar después de empezar.' };
  if (daysBetween(from, to).length > MAX_DAYS)
    return {
      problem: `El periodo no puede pasar de ${MAX_DAYS} días. Elige un rango más corto.`,
    };
  return { days: daysBetween(from, to) };
}
