/**
 * Una fila del "Reporte de citas asignadas" de Salud Plus
 * (`lib/citas/reporte-hospital.ts` del monolito). Puro: de los campos crudos a
 * una cita, o al motivo por el que no sirve.
 *
 * Del reporte solo entra lo que hace falta para el turno: documento, nombre,
 * hora, profesional, consultorio y procedimiento. Edad, teléfono, EPS… no.
 */
import { instantOf, isValidDate } from '../../appointments/helpers/local-time';
import { normalizeDocument } from '../../appointments/helpers/patient-document';

/** Algo del catálogo como lo trae el reporte: `key` empareja, `name` se ve. */
export interface Reference {
  key: string;
  name: string;
}

export interface DerivedService extends Reference {
  prefix: string;
}

export interface ReportRow {
  /** Fila del archivo, para señalarla en el resumen. */
  row: number;
  /** AAAA-MM-DD en la zona del negocio. */
  date: string;
  startsAt: Date;
  documentType: string | null;
  patientDocument: string;
  patientName: string;
  cups: string | null;
  procedure: string | null;
  professional: Reference;
  /** Hay filas sin consultorio. */
  office: Reference | null;
  service: DerivedService;
}

export interface RowError {
  row: number;
  /** Solo viaja en la respuesta al operador, nunca se guarda. */
  patient?: string;
  reason: string;
  /** El motivo sin datos del paciente, si `reason` los lleva. */
  reasonWithoutData?: string;
}

export interface ReportRead {
  rows: ReportRow[];
  errors: RowError[];
  /** Días distintos del archivo, ordenados. */
  dates: string[];
}

/** Lo que se guarda de un rechazo: fila y motivo, nada del paciente. */
export function errorsToStore(errors: readonly RowError[]) {
  return errors.map((e) => ({
    row: e.row,
    reason: e.reasonWithoutData ?? e.reason,
  }));
}

export const SERVICE_DENTISTRY: DerivedService = {
  key: 'ODONTOLOGIA',
  name: 'Odontología',
  prefix: 'O',
};

export const SERVICE_OUTPATIENT: DerivedService = {
  key: 'CONSULTA EXTERNA',
  name: 'Consulta externa',
  prefix: 'C',
};

/** Una celda o un atributo como texto; lo que no es texto ni número, vacío. */
export function plainText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (value instanceof Date) return value.toISOString();
  return '';
}

const withoutAccents = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '');

/** "YENNY  CORTES " → "YENNY CORTES": sin esto, cada espaciado sería otro médico. */
export function normalizeSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Con lo que se empareja algo del catálogo carga tras carga. */
export function keyOf(text: string): string {
  return withoutAccents(normalizeSpaces(text)).toUpperCase();
}

function serviceInText(text: string): DerivedService | null {
  const clean = withoutAccents(text).toUpperCase();
  if (clean.includes('ODONTOLOG')) return SERVICE_DENTISTRY;
  return clean.includes('CONSULTA EXTERNA') ? SERVICE_OUTPATIENT : null;
}

/**
 * Dos servicios: odontología y todo lo demás (consulta externa). Si el nombre
 * del consultorio dice el servicio, manda él: cada servicio numera sus puertas.
 */
export function serviceOfAppointment(
  procedure: string,
  office: string,
): DerivedService {
  return (
    serviceInText(office) ?? serviceInText(procedure) ?? SERVICE_OUTPATIENT
  );
}

/** La fecha escrita como AAAA-MM-DD, exista ese día o no. */
function dateShape(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return value.toISOString().slice(0, 10);
  const text = plainText(value).trim();
  const slashes = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slashes) {
    const [, day, month, year] = slashes;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  return iso ? iso[0].slice(0, 10) : null;
}

/** DD/MM/AAAA (o AAAA-MM-DD, o celda de Excel) a un día que EXISTE. */
export function normalizeDate(value: unknown): string | null {
  const shaped = dateShape(value);
  return shaped && isValidDate(shaped) ? shaped : null;
}

/** "07:00", "7:00" o "07:00:00" a "HH:MM". Una celda de hora de Excel, en UTC. */
export function normalizeTime(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const h = String(value.getUTCHours()).padStart(2, '0');
    const m = String(value.getUTCMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  const parts = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(plainText(value).trim());
  if (!parts) return null;
  const hours = Number(parts[1]);
  const minutes = Number(parts[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export interface RawFields {
  date: unknown;
  time: unknown;
  documentType: unknown;
  document: unknown;
  patientName: unknown;
  cups: unknown;
  procedure: unknown;
  office: unknown;
  professional: unknown;
}

const text = (value: unknown) => normalizeSpaces(plainText(value));

function dateReason(value: unknown): string {
  if (!text(value)) return 'Falta la fecha de la cita.';
  if (!dateShape(value))
    return `La fecha "${text(value)}" no se entiende. Debe venir como día/mes/año (DD/MM/AAAA).`;
  return `La fecha "${text(value)}" no existe en el calendario. El reporte debe traerla como día/mes/año (DD/MM/AAAA).`;
}

function timeReason(value: unknown): string {
  if (!text(value)) return 'Falta la hora de la cita.';
  return `La hora "${text(value)}" no se entiende. Debe venir como hora:minutos (por ejemplo 07:30).`;
}

function rejection(row: number, patient: string, reason: string): RowError {
  return patient ? { row, patient, reason } : { row, reason };
}

/** Una fila mala no tumba la carga: devuelve el motivo en vez de lanzar. */
export function parseRow(
  row: number,
  raw: RawFields,
  timeZone: string,
): ReportRow | RowError {
  const patientName = text(raw.patientName);
  const date = normalizeDate(raw.date);
  if (!date) return rejection(row, patientName, dateReason(raw.date));
  const time = normalizeTime(raw.time);
  if (!time) return rejection(row, patientName, timeReason(raw.time));
  const document = normalizeDocument(text(raw.document));
  if (!document)
    return rejection(row, patientName, 'Falta el documento del paciente.');
  if (!patientName)
    return {
      row,
      reason: `Falta el nombre del paciente (documento ${document}).`,
      reasonWithoutData: 'Falta el nombre del paciente.',
    };
  const professionalName = text(raw.professional);
  if (!professionalName)
    return rejection(
      row,
      patientName,
      'Falta el profesional que atiende la cita.',
    );
  const officeName = text(raw.office);
  const procedure = text(raw.procedure);
  return {
    row,
    date,
    startsAt: instantOf(date, time, timeZone),
    documentType: text(raw.documentType) || null,
    patientDocument: document,
    patientName,
    cups: text(raw.cups) || null,
    procedure: procedure || null,
    professional: { key: keyOf(professionalName), name: professionalName },
    office: officeName ? { key: keyOf(officeName), name: officeName } : null,
    service: serviceOfAppointment(procedure, officeName),
  };
}

export function isRowError(value: ReportRow | RowError): value is RowError {
  return 'reason' in value;
}

export function gather(parsed: Array<ReportRow | RowError>): ReportRead {
  const rows: ReportRow[] = [];
  const errors: RowError[] = [];
  for (const item of parsed) {
    if (isRowError(item)) errors.push(item);
    else rows.push(item);
  }
  return { rows, errors, dates: [...new Set(rows.map((r) => r.date))].sort() };
}
