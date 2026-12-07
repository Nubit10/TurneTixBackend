/**
 * Dónde atiende un médico un día (`consultorio-temporal.ts` del monolito).
 *
 * Las citas NO guardan consultorio: sale del médico. Un temporal vigente manda
 * sobre el habitual (`officeId` de la ficha); al terminar el plazo el médico
 * vuelve solo al suyo, porque su ficha nunca se tocó.
 */
import { addDays } from '../../appointments/helpers/local-time';

export interface AssignmentLike {
  id: string;
  professionalId: string;
  officeId: string;
  startDate: string;
  endDate: string;
  createdAt: Date;
  cancelledAt: Date | null;
}

/** Más de un año ya no es temporal: es cambiar el consultorio habitual. */
export const MAX_DAYS = 366;

export function covers(assignment: AssignmentLike, day: string): boolean {
  return (
    !assignment.cancelledAt &&
    assignment.startDate <= day &&
    day <= assignment.endDate
  );
}

/** La que manda ese día, o null. Si dos se solapan manda la más reciente. */
export function assignmentOn<A extends AssignmentLike>(
  assignments: readonly A[],
  professionalId: string,
  day: string,
): A | null {
  const valid = assignments.filter(
    (a) => a.professionalId === professionalId && covers(a, day),
  );
  valid.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return valid[0] ?? null;
}

/** El consultorio de ese día: el temporal, o el habitual. */
export function officeIdOn(
  professional: { id: string; officeId: string | null },
  assignments: readonly AssignmentLike[],
  day: string,
): string | null {
  return (
    assignmentOn(assignments, professional.id, day)?.officeId ??
    professional.officeId ??
    null
  );
}

/** Como lo lee la tarjeta de Citas: "solo hoy", "solo este día" o "hasta el DD/MM". */
export function periodLabel(
  assignment: { endDate: string },
  day: string,
  today: string,
): string {
  if (assignment.endDate !== day)
    return `hasta el ${dayAndMonth(assignment.endDate)}`;
  return day === today ? 'solo hoy' : 'solo este día';
}

export function dayAndMonth(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** Lo del plazo que no depende de nadie más. */
export function periodProblem(request: {
  from: string;
  to: string;
  today: string;
}): string | null {
  if (request.from < request.today)
    return 'No se puede cambiar el consultorio de un día que ya pasó.';
  if (request.to < request.from)
    return 'La fecha final no puede ser antes del día elegido.';
  if (request.to > addDays(request.from, MAX_DAYS))
    return 'El plazo es mayor a un año: para eso cambia el consultorio habitual en Profesionales.';
  return null;
}

/** Qué le pasa a un temporal al cancelarlo hoy. */
export type Closing =
  { type: 'cancel' } | { type: 'trim'; endDate: string } | { type: 'none' };

export const ALREADY_ENDED =
  'Ese cambio de consultorio ya terminó: no hay nada que cancelar.';

/**
 * Cancelar NO reescribe días pasados: esos días se atendió en el temporal.
 * Uno que empezó antes de hoy se recorta hasta ayer; uno ya terminado no se toca.
 * `null` = ya terminó (error de negocio).
 */
export function closingOf(
  assignment: Pick<AssignmentLike, 'startDate' | 'endDate' | 'cancelledAt'>,
  today: string,
): Closing | null {
  if (assignment.cancelledAt) return { type: 'none' };
  if (assignment.endDate < today) return null;
  if (assignment.startDate < today)
    return { type: 'trim', endDate: addDays(today, -1) };
  return { type: 'cancel' };
}
