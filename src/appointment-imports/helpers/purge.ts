/**
 * Anonimizar los datos de pacientes de los días viejos (`lib/citas/purga.ts`).
 *
 * Se vacían nombre y documento y se conserva la fila: de las citas pasadas
 * salen la inasistencia y las jornadas. El documento anónimo lleva el id de la
 * cita detrás para no chocar con el índice único del día. El turno guarda su
 * propia copia del nombre y pierde la suya en la misma purga (SPEC-50). Puro.
 */
import { isValidDate } from '../../appointments/helpers/local-time';

export const ANON_MARK = 'ANON-';
export const ANONYMOUS_NAME = 'Paciente anonimizado';
export const MONTHS_KEPT = 6;

/** Lo que una purga toca, o tocaría. */
export interface PurgeSummary {
  /** Se anonimiza lo anterior a este día; el día en sí no se toca. */
  before: string;
  /** Días distintos con algo por anonimizar, sean citas o turnos. */
  days: number;
  appointments: number;
  tickets: number;
}

/** Las filas de un día que todavía llevan datos del paciente. */
export interface DayCount {
  date: string;
  count: number;
}

export function purgeSummary(
  before: string,
  appointments: readonly DayCount[],
  tickets: readonly DayCount[],
): PurgeSummary {
  const total = (days: readonly DayCount[]) =>
    days.reduce((sum, { count }) => sum + count, 0);
  return {
    before,
    days: new Set([...appointments, ...tickets].map(({ date }) => date)).size,
    appointments: total(appointments),
    tickets: total(tickets),
  };
}

/** Hoy menos N meses (por meses, como lo piensa quien lo decide). */
export function retentionLimit(today: string, months = MONTHS_KEPT): string {
  const [year, month, day] = today.split('-').map(Number);
  // El 31 en un mes de 30 se va al 1 del siguiente: un día de más conservado.
  return new Date(Date.UTC(year, month - 1 - months, day))
    .toISOString()
    .slice(0, 10);
}

/** El límite tiene que ser un día pasado: con hoy o mañana entraría la agenda que se está atendiendo. */
export function limitProblem(before: string, today: string): string | null {
  if (!isValidDate(before)) return 'La fecha límite no es válida.';
  if (before > today)
    return `El ${before} no ha pasado todavía. Solo se pueden purgar días ya cerrados.`;
  if (before === today)
    return 'Hoy no se purga: es la agenda que se está atendiendo ahora mismo.';
  return null;
}
