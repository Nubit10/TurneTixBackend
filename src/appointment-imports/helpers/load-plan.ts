/**
 * Qué hacer con cada fila del reporte: crearla, actualizarla u omitirla
 * (`lib/citas/plan-de-carga.ts`). Puro: de esto dependen la idempotencia y que
 * no se toque a un paciente que ya llegó.
 */
import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';
import { personKey } from '../../common/helpers/person-key';

/**
 * Quién es el paciente en las claves: su documento, o su nombre si el archivo
 * no lo trae (SPEC-49, regla 13). El `~` los separa: un nombre no es un número.
 */
export function whoOf(patient: {
  patientDocument: string | null;
  patientName: string;
}): string {
  return patient.patientDocument ?? `~${personKey(patient.patientName)}`;
}

/** Día, paciente (`whoOf`), médico DEL REPORTE e instante. */
export function appointmentKey(
  date: string,
  who: string,
  professionalId: string,
  startsAt: Date,
): string {
  return `${date}|${who}|${professionalId}|${startsAt.toISOString()}`;
}

/** Sin el médico: solo para las citas pasadas a otro profesional. */
export function patientKey(date: string, who: string, startsAt: Date): string {
  return `${date}|${who}|${startsAt.toISOString()}`;
}

/** Lo que la carga puede corregir de una cita. */
export interface AppointmentData {
  patientName: string;
  documentType: string | null;
  procedure: string | null;
  cups: string | null;
  serviceId: string;
  /** SPEC-49: el que faltaba se completa; uno que ya está no se cambia. */
  patientDocument?: string | null;
  patientFirstName?: string | null;
}

/** De la fila: lo que su archivo no trae va `undefined` y no se toca. */
export type RowData = Pick<AppointmentData, 'patientName' | 'serviceId'> &
  Partial<AppointmentData>;

export interface StoredAppointment extends AppointmentData {
  id: string;
  status: AppointmentStatus;
  /** Pasada a otro profesional a mano: la carga no le revierte el servicio. */
  reassigned: boolean;
}

export type SkipReason = 'repeatedInFile' | 'unchanged' | 'patientArrived';

export type RowDecision =
  | { action: 'create' }
  | { action: 'update'; id: string; data: Partial<AppointmentData> }
  | { action: 'skip'; reason: SkipReason };

/**
 * `seen`: esta misma cita ya apareció antes EN ESTE ARCHIVO. Que el médico no
 * atienda NO es motivo de omitir: su cita se guarda y queda oculta al leer.
 */
export function decideRow(request: {
  row: RowData;
  stored?: StoredAppointment;
  seen: boolean;
}): RowDecision {
  if (request.seen) return { action: 'skip', reason: 'repeatedInFile' };
  if (!request.stored) return { action: 'create' };
  // Llegó, la atendieron o alguien la canceló aquí: la carga no manda.
  if (request.stored.status !== AppointmentStatus.SCHEDULED)
    return { action: 'skip', reason: 'patientArrived' };
  const data = changedFields(request.stored, request.row);
  if (Object.keys(data).length === 0)
    return { action: 'skip', reason: 'unchanged' };
  return { action: 'update', id: request.stored.id, data };
}

/** Solo lo que de verdad difiere. */
function changedFields(
  stored: StoredAppointment,
  row: RowData,
): Partial<AppointmentData> {
  const data: Partial<AppointmentData> = {};
  if (stored.patientName !== row.patientName) {
    data.patientName = row.patientName;
    // Los nombres de antes ya no son los de este nombre.
    if (stored.patientFirstName && !row.patientFirstName)
      data.patientFirstName = null;
  }
  if (
    row.documentType !== undefined &&
    stored.documentType !== row.documentType
  )
    data.documentType = row.documentType;
  if (row.procedure !== undefined && stored.procedure !== row.procedure)
    data.procedure = row.procedure;
  if (row.cups !== undefined && stored.cups !== row.cups) data.cups = row.cups;
  if (row.patientDocument && !stored.patientDocument)
    data.patientDocument = row.patientDocument;
  if (row.patientFirstName && stored.patientFirstName !== row.patientFirstName)
    data.patientFirstName = row.patientFirstName;
  if (!stored.reassigned && stored.serviceId !== row.serviceId)
    data.serviceId = row.serviceId;
  return data;
}

/** `null`: la fila no tiene médico resuelto. */
export type RowKeys = {
  ofAppointment: string;
  ofPatient: string;
  /** La misma clave con el nombre en vez del documento (SPEC-49). */
  ofName?: string;
} | null;

/**
 * La cita guardada de cada fila. Primero las filas exactas (mismo médico del
 * reporte). Las que no casaron buscan, entre las que nadie reclamó y una fila
 * por cita: por el nombre, si a uno de los dos lados le falta el documento
 * (SPEC-49, regla 14); y después, entre las reasignadas.
 */
export function matchRows<T>(
  index: {
    byProfessional: ReadonlyMap<string, T>;
    reassignedByPatient: ReadonlyMap<string, T>;
    byName?: ReadonlyMap<string, T>;
  },
  rows: readonly RowKeys[],
): (T | undefined)[] {
  const exact = rows.map((r) =>
    r ? index.byProfessional.get(r.ofAppointment) : undefined,
  );
  const claimed = new Set(exact.filter((a) => a !== undefined));
  const claim = (found: T | undefined): T | undefined => {
    if (found === undefined || claimed.has(found)) return undefined;
    claimed.add(found);
    return found;
  };
  const named = rows.map((r, i) =>
    exact[i] === undefined && r?.ofName
      ? claim(index.byName?.get(r.ofName))
      : exact[i],
  );
  return rows.map((r, i) =>
    named[i] === undefined && r
      ? claim(index.reassignedByPatient.get(r.ofPatient))
      : named[i],
  );
}

/** Una cita guardada o una fila que se quedó sin pareja, para `planMoves`. */
export interface Unmatched<T> {
  value: T;
  /** Médico del reporte y paciente (`whoOf`). */
  person: string;
}

/**
 * La cita que cambió de hora (SPEC-49, regla 17): a esa persona, con ese
 * médico, le falta UNA cita guardada y le sobra UNA fila. Con más de una no se
 * adivina. Devuelve la guardada de cada fila que se mueve.
 */
export function planMoves<S, R>(
  stored: readonly Unmatched<S>[],
  rows: readonly Unmatched<R>[],
): Map<R, S> {
  const onlyOnes = <T>(list: readonly Unmatched<T>[]) => {
    const groups = new Map<string, T[]>();
    for (const { person, value } of list)
      groups.set(person, [...(groups.get(person) ?? []), value]);
    return new Map(
      [...groups].flatMap(([person, values]) =>
        values.length === 1 ? [[person, values[0]] as const] : [],
      ),
    );
  };
  const missing = onlyOnes(stored);
  const moves = new Map<R, S>();
  for (const [person, row] of onlyOnes(rows)) {
    const found = missing.get(person);
    if (found !== undefined) moves.set(row, found);
  }
  return moves;
}
