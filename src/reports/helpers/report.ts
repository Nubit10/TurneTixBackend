/**
 * REPORTES (SPEC-27): la fila de cada turno y los resúmenes. Portado de
 * `lib/reportes/{filas,resumen,por-profesional}.ts`. Puro.
 *
 * Los resúmenes se arman con conteos agrupados que da la base (D2): así salen
 * completos aunque las filas vengan recortadas (`truncated`).
 */
import { TicketStatus } from '../../tickets/interfaces/ticket-status';

/** Una celda de `GROUP BY professionalId, serviceId, status`. */
export interface TicketGroup {
  professionalId: string | null;
  serviceId: string;
  status: TicketStatus;
  count: number;
  /** Cuántos tienen primer llamado (no antes de su llegada). */
  called: number;
  /** Suma de segundos de la llegada al PRIMER llamado de esos. */
  waitSeconds: number;
}

export type ByStatus = Record<TicketStatus, number>;

export interface Summary {
  total: number;
  attended: number;
  absent: number;
  /** Minutos promedio de la llegada al primer llamado; null si nadie fue llamado. */
  averageWaitMin: number | null;
  byStatus: ByStatus;
}

export interface ProfessionalSummary {
  /** null = turnos sin médico ("Sin profesional"). */
  professionalId: string | null;
  name: string;
  /** Sus servicios en el periodo, separados por coma. */
  service: string;
  total: number;
  attended: number;
  absent: number;
  cancelled: number;
  /** En espera, llamados o en atención: los que el periodo dejó sin cerrar. */
  pending: number;
  attendedPercent: number;
  averageWaitMin: number | null;
}

export const NO_PROFESSIONAL = 'Sin profesional';
export const NONE = '—';

const zeroByStatus = (): ByStatus =>
  Object.fromEntries(
    Object.values(TicketStatus).map((s) => [s, 0]),
  ) as ByStatus;

/** La misma regla para el resumen general y el de cada médico. */
export function summarize(groups: readonly TicketGroup[]): Summary {
  const byStatus = zeroByStatus();
  let called = 0;
  let waitSeconds = 0;
  for (const group of groups) {
    byStatus[group.status] += group.count;
    called += group.called;
    waitSeconds += group.waitSeconds;
  }
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
  return {
    total,
    attended: byStatus[TicketStatus.ATTENDED],
    absent: byStatus[TicketStatus.ABSENT],
    averageWaitMin: called > 0 ? Math.round(waitSeconds / called / 60) : null,
    byStatus,
  };
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });

export function byProfessional(
  groups: readonly TicketGroup[],
  names: { professionals: Map<string, string>; services: Map<string, string> },
): ProfessionalSummary[] {
  const perDoctor = new Map<string, TicketGroup[]>();
  for (const group of groups) {
    const key = group.professionalId ?? '';
    perDoctor.set(key, [...(perDoctor.get(key) ?? []), group]);
  }
  return [...perDoctor]
    .map(([key, list]): ProfessionalSummary => {
      const summary = summarize(list);
      const { byStatus } = summary;
      const services = [...new Set(list.map((g) => g.serviceId))].map(
        (id) => names.services.get(id) ?? NONE,
      );
      return {
        professionalId: key || null,
        name: key ? (names.professionals.get(key) ?? NONE) : NO_PROFESSIONAL,
        service: services.join(', '),
        total: summary.total,
        attended: summary.attended,
        absent: summary.absent,
        cancelled: byStatus[TicketStatus.CANCELLED],
        pending:
          byStatus[TicketStatus.WAITING] +
          byStatus[TicketStatus.CALLED] +
          byStatus[TicketStatus.IN_SERVICE],
        attendedPercent: summary.total
          ? Math.round((summary.attended / summary.total) * 100)
          : 0,
        averageWaitMin: summary.averageWaitMin,
      };
    })
    .sort((a, b) => {
      if ((a.professionalId === null) !== (b.professionalId === null))
        return a.professionalId === null ? 1 : -1;
      return b.total - a.total || byName(a, b);
    });
}

/** "CC 1234567", o "—" si el turno no vino de una cita. */
export function documentOf(
  appointment: {
    documentType: string | null;
    patientDocument: string | null;
  } | null,
): string {
  if (!appointment?.patientDocument) return NONE;
  return [appointment.documentType, appointment.patientDocument]
    .filter(Boolean)
    .join(' ');
}
