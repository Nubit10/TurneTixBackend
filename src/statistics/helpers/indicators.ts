/**
 * Cómo se arman las cifras de las Estadísticas (SPEC-29). Los conteos y los
 * tiempos salen de la base (`GROUP BY`); aquí solo se convierten, se redondean
 * y se juntan, con una sola regla para el total y cada agrupación: un informe
 * que no cuadra consigo mismo no sirve para decidir nada (monolito:
 * `lib/turnos/estadisticas.ts`).
 */
import { daysBetween } from '../../appointments/helpers/local-time';

/** Un tiempo en minutos: promedio, mediana, percentil 90 y sobre cuántos. */
export interface TimeStats {
  avg: number | null;
  median: number | null;
  p90: number | null;
  samples: number;
}

export interface Indicators {
  tickets: number;
  attended: number;
  absent: number;
  pending: number;
  cancelled: number;
  autoClosed: number;
  appointments: number;
  noShows: number;
  noShowPercent: number | null;
  attendedPercent: number | null;
  waitMin: TimeStats;
  serviceMin: TimeStats;
}

/** Lo que devuelve la base por grupo de turnos (todo llega como texto o null). */
export interface RawTicketRow {
  key: string | null;
  tickets: string | number | null;
  attended: string | number | null;
  absent: string | number | null;
  pending: string | number | null;
  cancelled: string | number | null;
  autoClosed: string | number | null;
  waitAvg: string | number | null;
  waitMedian: string | number | null;
  waitP90: string | number | null;
  waitSamples: string | number | null;
  serviceAvg: string | number | null;
  serviceMedian: string | number | null;
  serviceP90: string | number | null;
  serviceSamples: string | number | null;
}

/** Lo que devuelve la base por grupo de citas. */
export interface RawAppointmentRow {
  key: string | null;
  appointments: string | number | null;
  noShows: string | number | null;
}

const count = (value: string | number | null | undefined): number =>
  value === null || value === undefined ? 0 : Number(value);

/** Minutos con un decimal; `null` se queda `null` (nunca 0). */
export function oneDecimal(
  value: string | number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  return Math.round(Number(value) * 10) / 10;
}

/** Minutos enteros; `null` se queda `null`. */
export function whole(
  value: string | number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  return Math.round(Number(value));
}

/** Porcentaje con un decimal; sin base (0) → `null`, no 0 ni NaN. */
export function percent(part: number, of: number): number | null {
  if (of <= 0) return null;
  return Math.round((part / of) * 1000) / 10;
}

export function timeStats(
  avg: string | number | null,
  median: string | number | null,
  p90: string | number | null,
  samples: string | number | null,
): TimeStats {
  const n = count(samples);
  if (n === 0) return { avg: null, median: null, p90: null, samples: 0 };
  return {
    avg: oneDecimal(avg),
    median: whole(median),
    p90: whole(p90),
    samples: n,
  };
}

/** Las cifras de un grupo (reglas 4 a 13). Sin turnos o sin citas, en cero. */
export function indicatorsOf(
  ticket: RawTicketRow | undefined,
  appointment: RawAppointmentRow | undefined,
): Indicators {
  const attended = count(ticket?.attended);
  const absent = count(ticket?.absent);
  const appointments = count(appointment?.appointments);
  const noShows = count(appointment?.noShows);
  return {
    tickets: count(ticket?.tickets),
    attended,
    absent,
    pending: count(ticket?.pending),
    cancelled: count(ticket?.cancelled),
    autoClosed: count(ticket?.autoClosed),
    appointments,
    noShows,
    noShowPercent: percent(noShows, appointments),
    attendedPercent: percent(attended, attended + absent),
    waitMin: timeStats(
      ticket?.waitAvg ?? null,
      ticket?.waitMedian ?? null,
      ticket?.waitP90 ?? null,
      ticket?.waitSamples ?? null,
    ),
    serviceMin: timeStats(
      ticket?.serviceAvg ?? null,
      ticket?.serviceMedian ?? null,
      ticket?.serviceP90 ?? null,
      ticket?.serviceSamples ?? null,
    ),
  };
}

/** Indexa filas de la base por su clave. */
export function byKey<T extends { key: string | null }>(
  rows: readonly T[],
): Map<string | null, T> {
  return new Map(rows.map((row) => [row.key, row]));
}

/** Un grupo cuenta si tuvo algo: turnos, cancelados o citas. */
export function hasActivity(indicators: Indicators): boolean {
  return (
    indicators.tickets + indicators.cancelled + indicators.appointments > 0
  );
}

export interface DayPoint {
  date: string;
  tickets: number;
  attended: number;
  noShows: number;
  waitAvgMin: number | null;
}

/**
 * Una fila por día del periodo, también los días sin nada (en cero), para que
 * la gráfica no salte días (regla 17).
 */
export function fillDays(
  from: string,
  to: string,
  tickets: Map<string | null, RawTicketRow>,
  appointments: Map<string | null, RawAppointmentRow>,
): DayPoint[] {
  return daysBetween(from, to).map((date) => {
    const t = tickets.get(date);
    return {
      date,
      tickets: count(t?.tickets),
      attended: count(t?.attended),
      noShows: count(appointments.get(date)?.noShows),
      waitAvgMin: count(t?.waitSamples) > 0 ? oneDecimal(t?.waitAvg) : null,
    };
  });
}

/** Orden de las tablas: más turnos primero, luego por nombre. */
export function byVolume<T extends { name: string; tickets: number }>(
  a: T,
  b: T,
): number {
  return b.tickets - a.tickets || a.name.localeCompare(b.name, 'es');
}

/** Sin nombre vigente (borrado): "—", como Reportes. */
export const NONE = '—';
