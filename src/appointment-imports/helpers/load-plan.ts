/**
 * Qué hacer con cada fila del reporte: crearla, actualizarla u omitirla
 * (`lib/citas/plan-de-carga.ts`). Puro: de esto dependen la idempotencia y que
 * no se toque a un paciente que ya llegó.
 */
import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';

/** Día, documento normalizado, médico DEL REPORTE e instante. */
export function appointmentKey(
  date: string,
  document: string,
  professionalId: string,
  startsAt: Date,
): string {
  return `${date}|${document}|${professionalId}|${startsAt.toISOString()}`;
}

/** Sin el médico: solo para las citas pasadas a otro profesional. */
export function patientKey(
  date: string,
  document: string,
  startsAt: Date,
): string {
  return `${date}|${document}|${startsAt.toISOString()}`;
}

/** Lo que la carga puede corregir de una cita. */
export interface AppointmentData {
  patientName: string;
  documentType: string | null;
  procedure: string | null;
  cups: string | null;
  serviceId: string;
}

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
  row: AppointmentData;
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
  row: AppointmentData,
): Partial<AppointmentData> {
  const data: Partial<AppointmentData> = {};
  if (stored.patientName !== row.patientName)
    data.patientName = row.patientName;
  if (stored.documentType !== row.documentType)
    data.documentType = row.documentType;
  if (stored.procedure !== row.procedure) data.procedure = row.procedure;
  if (stored.cups !== row.cups) data.cups = row.cups;
  if (!stored.reassigned && stored.serviceId !== row.serviceId)
    data.serviceId = row.serviceId;
  return data;
}

/** `null`: la fila no tiene médico resuelto. */
export type RowKeys = { ofAppointment: string; ofPatient: string } | null;

/**
 * La cita guardada de cada fila, en DOS pasadas: primero las filas exactas
 * (mismo médico del reporte); luego las que no casaron buscan entre las
 * reasignadas que nadie reclamó, una fila por reasignada.
 */
export function matchRows<T>(
  index: {
    byProfessional: ReadonlyMap<string, T>;
    reassignedByPatient: ReadonlyMap<string, T>;
  },
  rows: readonly RowKeys[],
): (T | undefined)[] {
  const exact = rows.map((r) =>
    r ? index.byProfessional.get(r.ofAppointment) : undefined,
  );
  const claimed = new Set(exact.filter((a) => a !== undefined));
  return rows.map((r, i) => {
    if (exact[i] !== undefined) return exact[i];
    const found = r ? index.reassignedByPatient.get(r.ofPatient) : undefined;
    if (found === undefined || claimed.has(found)) return undefined;
    claimed.add(found);
    return found;
  });
}
