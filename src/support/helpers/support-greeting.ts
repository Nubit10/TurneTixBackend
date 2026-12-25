/** El saludo que responde solo a quien escribe al soporte (SPEC-59). */
import { wallClockOf } from '../../appointments/helpers/local-time';
import { closedText, SUPPORT_TIME_ZONE } from './support-hours';
import type { SupportSchedule } from './support-hours';

/** «buenos días» hasta el mediodía, «buenas tardes» hasta las 7 y «buenas noches». */
export function dayGreeting(now: Date): string {
  const { time } = wallClockOf(now, SUPPORT_TIME_ZONE);
  if (time < '12:00') return 'buenos días';
  return time < '19:00' ? 'buenas tardes' : 'buenas noches';
}

export function greetingText(
  schedule: Pick<SupportSchedule, 'attending' | 'opensAt'>,
  now = new Date(),
): string {
  const hello = `Hola, ${dayGreeting(now)}. Gracias por escribirnos.`;
  return schedule.attending
    ? `${hello} En un momento uno de nuestros ingenieros te responde.`
    : `${hello} Tu mensaje quedó guardado. ${closedText(schedule, now)}`;
}

/** Se saluda una vez al día: no en cada mensaje. */
export function isNewDay(last: Date, now = new Date()): boolean {
  const dayOf = (date: Date) => wallClockOf(date, SUPPORT_TIME_ZONE).date;
  return dayOf(last) !== dayOf(now);
}
