/**
 * Días y horas en la zona horaria del NEGOCIO (`businesses.timeZone`).
 *
 * El cuerpo de las citas trae `date` + `time` locales (decisión de SPEC-08);
 * aquí se pasan a instante y de vuelta, sin depender de la zona del servidor
 * ni de la de la base.
 */
import { STRICT_TIME, toMinutes } from '../../settings/helpers/shifts';

export const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/** Una fecha AAAA-MM-DD que EXISTE ("2026-02-30" cumple el formato y no existe). */
export function isValidDate(date: string): boolean {
  if (!DATE_FORMAT.test(date)) return false;
  const instant = new Date(`${date}T00:00:00Z`);
  return (
    !Number.isNaN(instant.getTime()) &&
    instant.toISOString().slice(0, 10) === date
  );
}

export function isValidTime(time: string): boolean {
  return STRICT_TIME.test(time);
}

interface WallClock {
  date: string;
  time: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function partsOf(instant: Date, timeZone: string) {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return parts as Record<
    'year' | 'month' | 'day' | 'hour' | 'minute' | 'second',
    string
  >;
}

/**
 * Un cambio de horario cae siempre en un cuarto de hora: dentro de uno, el
 * desfase no cambia y se calcula una sola vez. `Intl` cuesta unos 5 µs por
 * fecha y un informe de tres meses convierte 40 000 (SPEC-57).
 */
const SLICE_MS = 15 * 60_000;
const MAX_SLICES = 20_000;
const offsets = new Map<string, number>();

function cachedOffsetMs(instant: number, timeZone: string): number {
  const slice = Math.floor(instant / SLICE_MS);
  const key = `${timeZone}|${slice}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    offset = offsetMs(slice * SLICE_MS, timeZone);
    if (offsets.size >= MAX_SLICES) offsets.clear();
    offsets.set(key, offset);
  }
  return offset;
}

/** El día y la hora que marca el reloj del negocio en ese instante. */
export function wallClockOf(instant: Date, timeZone: string): WallClock {
  const year = instant.getUTCFullYear();
  if (year > 1950 && year < 9000) {
    const local =
      instant.getTime() + cachedOffsetMs(instant.getTime(), timeZone);
    const iso = new Date(local).toISOString();
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }
  const p = partsOf(instant, timeZone);
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
  };
}

export function todayIn(timeZone: string, now = new Date()): string {
  return wallClockOf(now, timeZone).date;
}

/** Cuánto va adelantado el reloj del negocio respecto a UTC en ese instante. */
function offsetMs(instant: number, timeZone: string): number {
  const p = partsOf(new Date(instant), timeZone);
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Lo mismo en minutos (Colombia, -300): un televisor viejo no sabe de zonas. */
export const utcOffsetOf = (instant: Date, timeZone: string): number =>
  Math.round(offsetMs(instant.getTime(), timeZone) / 60_000);

/** El instante en que el reloj del negocio marca ese día y esa hora. */
export function instantOf(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const minutes = toMinutes(time);
  const wall = Date.UTC(year, month - 1, day, 0, minutes);
  // Dos pasadas: la segunda corrige si el cambio de horario cae en medio.
  let instant = wall - offsetMs(wall, timeZone);
  instant = wall - offsetMs(instant, timeZone);
  return new Date(instant);
}

/** El día AAAA-MM-DD `days` días después (o antes, con negativos). */
export function addDays(date: string, days: number): string {
  const instant = new Date(`${date}T12:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

/** Todos los días de `from` a `to`, ambos incluidos (vacío si `to < from`). */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** "13:05" → "1:05 p. m." (`horaEn12` del monolito). */
export function time12(time: string): string {
  const minutes = toMinutes(time);
  if (!Number.isFinite(minutes)) return time;
  const hours = Math.floor(minutes / 60);
  const minute = String(minutes % 60).padStart(2, '0');
  return `${hours % 12 || 12}:${minute} ${hours < 12 ? 'a. m.' : 'p. m.'}`;
}
