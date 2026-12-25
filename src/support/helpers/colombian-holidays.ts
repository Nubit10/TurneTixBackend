/**
 * Los festivos de Colombia (Ley 51 de 1983), calculados: no hay una lista que
 * actualizar cada año. Los usa el horario del soporte (SPEC-55).
 */
import { addDays } from '../../appointments/helpers/local-time';

const FIXED = ['01-01', '05-01', '07-20', '08-07', '12-08', '12-25'];
/** Si no caen lunes, se celebran el lunes siguiente. */
const MOVED_TO_MONDAY = [
  '01-06',
  '03-19',
  '06-29',
  '08-15',
  '10-12',
  '11-01',
  '11-11',
];
/** Días desde el Domingo de Pascua: Jueves y Viernes Santo, Ascensión, Corpus y Sagrado Corazón. */
const FROM_EASTER = [-3, -2, 43, 64, 71];

const byYear = new Map<number, ReadonlySet<string>>();

const pad = (n: number) => String(n).padStart(2, '0');

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Domingo de Pascua (algoritmo gregoriano de Meeus). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function colombianHolidays(year: number): ReadonlySet<string> {
  const known = byYear.get(year);
  if (known) return known;
  const easter = easterSunday(year);
  const holidays = new Set([
    ...FIXED.map((day) => `${year}-${day}`),
    ...MOVED_TO_MONDAY.map((day) => {
      const date = `${year}-${day}`;
      return addDays(date, (8 - weekday(date)) % 7);
    }),
    ...FROM_EASTER.map((days) => addDays(easter, days)),
  ]);
  byYear.set(year, holidays);
  return holidays;
}

/** `date` va como «2026-12-25». */
export const isColombianHoliday = (date: string) =>
  colombianHolidays(Number(date.slice(0, 4))).has(date);
