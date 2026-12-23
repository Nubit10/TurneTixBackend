/**
 * Una fila del archivo de citas: el "Reporte de citas asignadas" de Salud Plus
 * (`lib/citas/reporte-hospital.ts` del monolito) o el de otro sistema
 * (SPEC-49). Puro: de los campos crudos a una cita, o al motivo por el que no
 * sirve.
 *
 * Del reporte solo entra lo que hace falta para el turno: documento, nombre,
 * hora, profesional, consultorio y procedimiento. Edad, teléfono, EPS… no.
 */
import { instantOf, isValidDate } from '../../appointments/helpers/local-time';
import { normalizeDocument } from '../../appointments/helpers/patient-document';
import {
  DateOrder,
  FormatRules,
  FormatUsed,
} from '../interfaces/import-format';
import { nameFromParts, orderedName } from './person-name';

/** Algo del catálogo como lo trae el reporte: `key` empareja, `name` se ve. */
export interface Reference {
  key: string;
  name: string;
}

export type DerivedService = Reference;

/** El médico: `written`, tal como viene; `name`, con los nombres primero. */
export interface ProfessionalReference extends Reference {
  written: string;
}

export interface ReportRow {
  /** Fila del archivo, para señalarla en el resumen. */
  row: number;
  /** AAAA-MM-DD en la zona del negocio. */
  date: string;
  startsAt: Date;
  documentType: string | null;
  /** Null si el archivo del negocio no lo trae (SPEC-49). */
  patientDocument: string | null;
  patientName: string;
  /** Solo los nombres, si el formato permite saberlos. */
  patientFirstName: string | null;
  cups: string | null;
  procedure: string | null;
  professional: ProfessionalReference;
  /** Hay filas sin consultorio, y formatos que no lo usan. */
  office: Reference | null;
  /** Null: el de la ficha del médico (SPEC-49, regla 11). */
  service: DerivedService | null;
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
  /** Con qué formato se leyó (SPEC-49); sin él, el archivo no se pudo leer. */
  format?: FormatUsed;
  /** El encabezado no es de ningún formato conocido: hay que preguntar. */
  unknown?: UnknownFormat;
}

/** Lo que se le muestra al administrador para que diga qué es cada columna. */
export interface UnknownFormat {
  columns: { header: string; samples: string[] }[];
  suggested: FormatRules & { columns: Partial<Record<string, string>> };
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
};

export const SERVICE_OUTPATIENT: DerivedService = {
  key: 'CONSULTA EXTERNA',
  name: 'Consulta externa',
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

const SIGNS = '[^\\p{L}\\p{N}]*';
const WRITTEN_TIME = new RegExp(
  `^${SIGNS}(\\d{1,2}):(\\d{2})(?::\\d{2}(?:\\.\\d+)?)?\\s*(?:([ap])\\.?\\s*m\\.?)?${SIGNS}$`,
  'iu',
);

const clock = (hours: number, minutes: number) =>
  `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;

/**
 * "07:00", "7:00", "07:00:00" o "2:30 p. m." a "HH:MM". Una celda de hora de
 * Excel, en UTC (o su fracción del día). Los signos que sobran ("07:15*") no
 * significan nada y se descartan (el dueño, 2026-12-22).
 */
export function normalizeTime(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime()))
    return clock(value.getUTCHours(), value.getUTCMinutes());
  if (typeof value === 'number' && value >= 0 && value < 1) {
    const minutes = Math.round(value * 1440);
    return minutes < 1440
      ? clock(Math.floor(minutes / 60), minutes % 60)
      : null;
  }
  const parts = WRITTEN_TIME.exec(plainText(value).trim());
  if (!parts) return null;
  let hours = Number(parts[1]);
  const minutes = Number(parts[2]);
  if (hours > 23 || minutes > 59) return null;
  const half = parts[3]?.toLowerCase();
  if (half === 'a') {
    if (hours > 12) return null;
    hours %= 12;
  } else if (half === 'p' && hours < 12) hours += 12;
  return clock(hours, minutes);
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/** Un número de Excel sin formato de fecha (46392) a su fecha; null si no lo es. */
function excelSerial(value: unknown): Date | null {
  return typeof value === 'number' && value > 20_000 && value < 80_000
    ? new Date(EXCEL_EPOCH + Math.round(value * DAY_MS))
    : null;
}

const WRITTEN_DATE =
  /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[T\s,]+(\S.*))?$/;

/** La fecha según el orden del formato, y la hora si va en la misma celda. */
function writtenDate(
  value: unknown,
  order: DateOrder,
): { date: string; rest: unknown } | null {
  const cell = value instanceof Date ? value : excelSerial(value);
  if (cell)
    return Number.isNaN(cell.getTime())
      ? null
      : {
          date: cell.toISOString().slice(0, 10),
          // Medianoche exacta es una celda de solo fecha: no trae hora.
          rest: cell.getTime() % DAY_MS === 0 ? '' : cell,
        };
  const parts = WRITTEN_DATE.exec(plainText(value).trim());
  if (!parts) return null;
  const [, a, b, c, rest] = parts;
  // Con el año delante no hay duda, diga lo que diga el formato.
  const [year, month, day] =
    a.length === 4 || order === DateOrder.YMD
      ? [a, b, c]
      : order === DateOrder.MDY
        ? [c, a, b]
        : [c, b, a];
  if (day.length > 2 || (year.length !== 4 && year.length !== 2)) return null;
  const full = year.length === 2 ? `20${year}` : year;
  return {
    date: `${full}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
    rest: rest ?? '',
  };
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
  /** Nombres y apellidos en columnas aparte (SPEC-49). */
  patientFirstName?: unknown;
  patientLastName?: unknown;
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
    patientFirstName: null,
    cups: text(raw.cups) || null,
    procedure: procedure || null,
    professional: {
      key: keyOf(professionalName),
      name: professionalName,
      written: professionalName,
    },
    office: officeName ? { key: keyOf(officeName), name: officeName } : null,
    service: serviceOfAppointment(procedure, officeName),
  };
}

const ORDER_TEXT: Record<DateOrder, string> = {
  [DateOrder.DMY]: 'día/mes/año (DD/MM/AAAA)',
  [DateOrder.MDY]: 'mes/día/año (MM/DD/AAAA)',
  [DateOrder.YMD]: 'año/mes/día (AAAA/MM/DD)',
};

/**
 * Una fila de un formato del negocio (SPEC-49): sin especialidad ni
 * consultorio, con el documento solo si viene, y los nombres en su orden.
 * `withTime`: la hora tiene su columna; si no, va en la celda de la fecha.
 */
export function parseFormatRow(
  row: number,
  raw: RawFields,
  timeZone: string,
  rules: FormatRules & { withTime: boolean },
): ReportRow | RowError {
  const apart =
    text(raw.patientFirstName) !== '' || text(raw.patientLastName) !== '';
  const patient = apart
    ? nameFromParts(text(raw.patientFirstName), text(raw.patientLastName))
    : orderedName(text(raw.patientName), rules.nameOrder);
  const written = writtenDate(raw.date, rules.dateOrder);
  if (!written || !isValidDate(written.date))
    return rejection(
      row,
      patient.full,
      !text(raw.date)
        ? 'Falta la fecha de la cita.'
        : `La fecha "${text(raw.date)}" ${written ? 'no existe en el calendario' : 'no se entiende'}. El formato la espera como ${ORDER_TEXT[rules.dateOrder]}.`,
    );
  const timeCell = rules.withTime ? raw.time : written.rest;
  const time = normalizeTime(timeCell);
  if (!time) return rejection(row, patient.full, timeReason(timeCell));
  if (!patient.full) return { row, reason: 'Falta el nombre del paciente.' };
  const professional = text(raw.professional);
  if (!professional)
    return rejection(
      row,
      patient.full,
      'Falta el profesional que atiende la cita.',
    );
  return {
    row,
    date: written.date,
    startsAt: instantOf(written.date, time, timeZone),
    documentType: text(raw.documentType) || null,
    patientDocument: normalizeDocument(text(raw.document)) || null,
    patientName: patient.full,
    patientFirstName: patient.first,
    cups: text(raw.cups) || null,
    procedure: text(raw.procedure) || null,
    professional: {
      key: keyOf(professional),
      name: orderedName(professional, rules.nameOrder).full,
      written: professional,
    },
    office: null,
    service: null,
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
