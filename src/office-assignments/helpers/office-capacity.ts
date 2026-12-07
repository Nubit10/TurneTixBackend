/**
 * Cuántos médicos caben en un consultorio en la misma jornada
 * (`cupo-de-consultorio.ts`, `consultorio-temporal.ts` y
 * `cambiar-consultorio-habitual.ts` del monolito).
 *
 * Hasta DOS. Y solo ocupa la puerta quien tiene pacientes en el plazo: uno que
 * no trabaja no estorba. Con uno que sí atiende se pregunta (intercambiar,
 * moverlo igual o no mover); con dos no cabe un tercero.
 */
import { daysBetween } from '../../appointments/helpers/local-time';
import { Shift } from '../../professionals/interfaces/shift';
import { AssignmentLike, officeIdOn } from './office-of-day';

export const DOCTORS_PER_OFFICE = 2;

export type OnConflict = 'swap' | 'continue';

/** Citas no canceladas de cada médico en el plazo: id → cuántas. */
export type PatientsByProfessional = Readonly<Record<string, number>>;

export interface Doctor {
  id: string;
  name: string;
  shift: Shift;
  officeId: string | null;
}

/** Lo que se le cuenta al operador antes de mover. */
export interface OfficeConflict {
  id: string;
  name: string;
  shift: Shift;
  patients: number;
}

export type CapacityDecision =
  | { type: 'move'; swapWith: Doctor[] }
  | { type: 'ask'; conflicts: OfficeConflict[] }
  | { type: 'full'; message: string };

/** `FULL_DAY` se cruza con todo; mañana y tarde no se cruzan entre sí. */
export function shiftsCross(a: Shift, b: Shift): boolean {
  return a === Shift.FULL_DAY || b === Shift.FULL_DAY || a === b;
}

export function decideCapacity(request: {
  occupants: readonly Doctor[];
  patients: PatientsByProfessional;
  onConflict?: OnConflict;
}): CapacityDecision {
  const { occupants, patients, onConflict } = request;
  const busy = occupants.filter((o) => (patients[o.id] ?? 0) > 0);
  if (busy.length >= DOCTORS_PER_OFFICE)
    return { type: 'full', message: fullMessage(busy) };
  if (busy.length === 0 || onConflict === 'continue')
    return { type: 'move', swapWith: [] };
  if (onConflict === 'swap') return { type: 'move', swapWith: busy };
  return {
    type: 'ask',
    conflicts: busy.map((o) => ({
      id: o.id,
      name: o.name,
      shift: o.shift,
      patients: patients[o.id] ?? 0,
    })),
  };
}

function fullMessage(busy: readonly Doctor[]): string {
  const names = busy.map((o) => o.name);
  const list = `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
  return `En ese consultorio ya atienden ${list} con pacientes en esa jornada. No cabe un tercer médico: elige otro consultorio.`;
}

const noOfficeToSwap = (name: string) =>
  `${name} no tiene consultorio para intercambiar.`;

/** Un movimiento: quién va a qué consultorio. */
export interface Move {
  professionalId: string;
  officeId: string;
}

export type Plan =
  | { type: 'ready'; moves: Move[] }
  | { type: 'conflict'; conflicts: OfficeConflict[] }
  | { type: 'error'; message: string };

export interface TemporaryRequest {
  professional: Doctor;
  officeId: string;
  from: string;
  to: string;
  /** Todos los médicos activos, para saber quién más usa el destino. */
  professionals: readonly Doctor[];
  assignments: readonly AssignmentLike[];
  patients: PatientsByProfessional;
  onConflict?: OnConflict;
}

/** Temporal: los ocupantes son quienes ALGÚN día del plazo están en el destino. */
export function planTemporary(request: TemporaryRequest): Plan {
  const days = daysBetween(request.from, request.to);
  const isThere = (doctor: Doctor, day: string) =>
    officeIdOn(doctor, request.assignments, day) === request.officeId;
  if (days.every((day) => isThere(request.professional, day)))
    return {
      type: 'error',
      message: 'El médico ya está en ese consultorio todo el plazo.',
    };
  const occupants = request.professionals.filter(
    (other) =>
      other.id !== request.professional.id &&
      shiftsCross(other.shift, request.professional.shift) &&
      days.some((day) => isThere(other, day)),
  );
  const origin = officeIdOn(
    request.professional,
    request.assignments,
    request.from,
  );
  return planFrom(request, occupants, origin);
}

export interface UsualRequest {
  professional: Doctor;
  officeId: string;
  professionals: readonly Doctor[];
  /** Citas de cada médico de hoy en adelante. */
  patients: PatientsByProfessional;
  onConflict?: OnConflict;
}

export const SAME_USUAL =
  'Ese ya es su consultorio habitual. Si hoy está en otro, cancela el cambio temporal.';

/** Definitivo: el choque se mira contra el HABITUAL de los demás. */
export function planUsual(request: UsualRequest): Plan {
  if (request.professional.officeId === request.officeId)
    return { type: 'error', message: SAME_USUAL };
  const occupants = request.professionals.filter(
    (other) =>
      other.id !== request.professional.id &&
      other.officeId === request.officeId &&
      shiftsCross(other.shift, request.professional.shift),
  );
  return planFrom(request, occupants, request.professional.officeId);
}

function planFrom(
  request: {
    professional: Doctor;
    officeId: string;
    patients: PatientsByProfessional;
    onConflict?: OnConflict;
  },
  occupants: readonly Doctor[],
  origin: string | null,
): Plan {
  const decision = decideCapacity({
    occupants,
    patients: request.patients,
    onConflict: request.onConflict,
  });
  if (decision.type === 'full')
    return { type: 'error', message: decision.message };
  if (decision.type === 'ask')
    return { type: 'conflict', conflicts: decision.conflicts };
  const asked: Move = {
    professionalId: request.professional.id,
    officeId: request.officeId,
  };
  if (decision.swapWith.length === 0) return { type: 'ready', moves: [asked] };
  if (!origin)
    return {
      type: 'error',
      message: noOfficeToSwap(request.professional.name),
    };
  return {
    type: 'ready',
    moves: [
      asked,
      ...decision.swapWith.map((o) => ({
        professionalId: o.id,
        officeId: origin,
      })),
    ],
  };
}
