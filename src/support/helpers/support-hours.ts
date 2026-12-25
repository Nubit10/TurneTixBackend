/**
 * El horario del soporte (SPEC-55), en un solo lugar. Lo fijó el dueño: de lunes
 * a viernes, de 8 a 12 y de 2 a 6. Es el de la empresa, no el de cada negocio. En
 * los festivos de Colombia no se atiende.
 */
import {
  addDays,
  instantOf,
  time12,
  wallClockOf,
} from '../../appointments/helpers/local-time';
import { isColombianHoliday } from './colombian-holidays';

export const SUPPORT_TIME_ZONE = 'America/Bogota';

export const SUPPORT_SHIFTS = [
  { from: '08:00', to: '12:00' },
  { from: '14:00', to: '18:00' },
] as const;

const SATURDAY = 6;
const SUNDAY = 0;

export interface SupportSchedule {
  /** Se está atendiendo ahora. */
  attending: boolean;
  /** Cuándo termina la jornada en curso; null si no hay ninguna. */
  until: string | null;
  /** Cuándo empieza la siguiente; null si se está atendiendo. */
  opensAt: string | null;
  /** Hoy es festivo. */
  holiday: boolean;
  /** El horario completo, listo para mostrar. */
  hours: string;
}

const isWorkday = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day !== SATURDAY && day !== SUNDAY && !isColombianHoliday(date);
};

const isoOf = (date: string, time: string) =>
  instantOf(date, time, SUPPORT_TIME_ZONE).toISOString();

export const SUPPORT_HOURS_TEXT = `De lunes a viernes, de ${SUPPORT_SHIFTS.map(
  ({ from, to }) => `${time12(from)} a ${time12(to)}`,
).join(' y de ')}, salvo festivos`;

export function supportSchedule(now = new Date()): SupportSchedule {
  const { date, time } = wallClockOf(now, SUPPORT_TIME_ZONE);
  if (isWorkday(date)) {
    const current = SUPPORT_SHIFTS.find((s) => s.from <= time && time < s.to);
    if (current)
      return {
        attending: true,
        until: isoOf(date, current.to),
        opensAt: null,
        holiday: false,
        hours: SUPPORT_HOURS_TEXT,
      };
  }
  return {
    attending: false,
    until: null,
    opensAt: nextOpening(date, time),
    holiday: isColombianHoliday(date),
    hours: SUPPORT_HOURS_TEXT,
  };
}

function nextOpening(date: string, time: string): string {
  const later = isWorkday(date) && SUPPORT_SHIFTS.find((s) => time < s.from);
  if (later) return isoOf(date, later.from);
  let day = addDays(date, 1);
  while (!isWorkday(day)) day = addDays(day, 1);
  return isoOf(day, SUPPORT_SHIFTS[0].from);
}
