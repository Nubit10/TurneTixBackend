/**
 * LEER LA AGENDA DEL SISTEMA DEL NEGOCIO (SPEC-34). Puro: rutas JSON,
 * plantillas con marcadores, fechas y horas en el formato del otro sistema,
 * y cada cita → el cuerpo de `appointment.upsert` (SPEC-32).
 */
import { wallClockOf } from '../../../appointments/helpers/local-time';
import type {
  ConnectorMapping,
  DateFormat,
  MappedStatus,
} from './connector-config';

/** `$.data.citas[0].id` sobre un objeto; undefined si no está. */
export function readPath(value: unknown, path: string): unknown {
  const steps = path.slice(1).match(/\.[A-Za-z_][\w-]*|\[\d+\]/g);
  let current: unknown = value;
  for (const step of steps ?? []) {
    if (current === null || current === undefined) return undefined;
    if (step.startsWith('[')) {
      if (!Array.isArray(current)) return undefined;
      current = current[Number(step.slice(1, -1))];
    } else {
      if (typeof current !== 'object' || Array.isArray(current))
        return undefined;
      current = (current as Record<string, unknown>)[step.slice(1)];
    }
  }
  return current;
}

/**
 * Pone los valores en `{{nombre}}`. En una URL van codificados; en un cuerpo
 * JSON, escapados como texto JSON (sin las comillas de fuera).
 */
export function fillTemplate(
  template: string,
  values: Record<string, string>,
  mode: 'url' | 'json' | 'raw',
): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, name: string) => {
    if (!(name in values)) return all;
    const value = values[name];
    if (mode === 'url') return encodeURIComponent(value);
    if (mode === 'json') return JSON.stringify(value).slice(1, -1);
    return value;
  });
}

/** Los marcadores que quedaron sin valor (para decirlo al configurar). */
export function unknownPlaceholders(
  template: string,
  known: readonly string[],
): string[] {
  const found = [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
  return [...new Set(found.filter((n) => !known.includes(n)))];
}

/** La fecha `YYYY-MM-DD` en el formato que pide su API (para `{{dateFormatted}}`). */
export function formatDate(date: string, format: DateFormat): string {
  const [y, m, d] = date.split('-');
  switch (format) {
    case 'DD/MM/YYYY':
      return `${d}/${m}/${y}`;
    case 'MM/DD/YYYY':
      return `${m}/${d}/${y}`;
    case 'DD-MM-YYYY':
      return `${d}-${m}-${y}`;
    case 'YYYYMMDD':
      return `${y}${m}${d}`;
    default:
      return date;
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

function validYmd(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d
  )
    return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Su fecha → `YYYY-MM-DD` (y la hora, si es ISO con hora: en la zona del
 * negocio). null si no se entiende.
 */
export function parseDate(
  raw: unknown,
  format: DateFormat,
  timeZone: string,
): { date: string; time: string | null } | null {
  const value = typeof raw === 'number' ? String(raw) : raw;
  if (typeof value !== 'string') return null;
  const t = value.trim();
  let m: RegExpExecArray | null;
  switch (format) {
    case 'YYYY-MM-DD':
      m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
      return m ? wrap(validYmd(+m[1], +m[2], +m[3])) : null;
    case 'DD/MM/YYYY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
      return m ? wrap(validYmd(+m[3], +m[2], +m[1])) : null;
    case 'MM/DD/YYYY':
      m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
      return m ? wrap(validYmd(+m[3], +m[1], +m[2])) : null;
    case 'DD-MM-YYYY':
      m = /^(\d{1,2})-(\d{1,2})-(\d{4})/.exec(t);
      return m ? wrap(validYmd(+m[3], +m[2], +m[1])) : null;
    case 'YYYYMMDD':
      m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
      return m ? wrap(validYmd(+m[1], +m[2], +m[3])) : null;
    case 'ISO': {
      // Sin zona ("2026-12-11T09:20:00") es la hora del negocio, tal cual.
      const local =
        /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?(?::\d{2}(?:\.\d+)?)?$/.exec(
          t,
        );
      if (local) {
        const date = validYmd(+local[1], +local[2], +local[3]);
        if (!date) return null;
        return { date, time: local[4] ? `${local[4]}:${local[5]}` : null };
      }
      const ms = Date.parse(t);
      if (!/^\d{4}-\d{2}-\d{2}T/.test(t) || Number.isNaN(ms)) return null;
      const wall = wallClockOf(new Date(ms), timeZone);
      return { date: wall.date, time: wall.time };
    }
  }
}

function wrap(date: string | null) {
  return date ? { date, time: null } : null;
}

/** `9:05`, `09:05:00`, `2:30 PM`, `2:30 p. m.` → `HH:MM`; null si no. */
export function parseTime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:([aApP])\.?\s*[mM]\.?)?$/.exec(
    raw.trim(),
  );
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (minute > 59) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    const pm = m[3].toLowerCase() === 'p';
    hour = (hour % 12) + (pm ? 12 : 0);
  }
  if (hour > 23) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

/** El cuerpo de `appointment.upsert` que sale de una cita suya. */
export interface MappedAppointment {
  externalId: string;
  patient: { document: string; name: string; documentType?: string };
  /** El genérico manda la clave; Salud Plus (SPEC-40), el médico ya enlazado. */
  professionalKey?: string;
  professionalId?: string;
  serviceKey?: string;
  date: string;
  time: string;
  status?: 'CANCELLED';
  procedure?: string;
  cups?: string;
}

export interface MappingError {
  index: number;
  externalId: string | null;
  field: string;
  message: string;
}

export type MapResult =
  | { kind: 'ok'; item: MappedAppointment }
  | { kind: 'ignored'; externalId: string | null }
  | { kind: 'error'; error: MappingError };

/** Un valor suyo para el mensaje de error, corto. */
const shown = (v: unknown): string =>
  (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? String(v)
    : v === undefined || v === null
      ? ''
      : JSON.stringify(v)
  ).slice(0, 60);

const asText = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'string' && v.trim()) return v.trim();
  return null;
};

/** Una cita suya, leída con el mapeo. Nunca lanza. */
export function mapItem(
  raw: unknown,
  index: number,
  mapping: ConnectorMapping,
  timeZone: string,
): MapResult {
  const { fields } = mapping;
  const read = (p: string | null) => (p ? asText(readPath(raw, p)) : null);
  const externalId = read(fields.externalId);
  const error = (field: string, message: string): MapResult => ({
    kind: 'error',
    error: { index, externalId, field, message },
  });
  if (!raw || typeof raw !== 'object')
    return error('item', 'La cita no es un objeto.');
  if (!externalId) return error('externalId', 'No trae el id de la cita.');

  let status: MappedStatus = 'SCHEDULED';
  if (fields.status) {
    const value = read(fields.status)?.toUpperCase();
    if (value && mapping.statusMap[value]) status = mapping.statusMap[value];
  }
  if (status === 'IGNORE') return { kind: 'ignored', externalId };

  const document = read(fields.patientDocument);
  if (!document)
    return error('patientDocument', 'No trae el documento del paciente.');
  const name = read(fields.patientName);
  if (!name) return error('patientName', 'No trae el nombre del paciente.');
  const professionalKey = read(fields.professionalKey);
  if (!professionalKey)
    return error('professionalKey', 'No trae la clave del profesional.');
  const rawDate = fields.date ? readPath(raw, fields.date) : undefined;
  const parsed = parseDate(rawDate, mapping.dateFormat, timeZone);
  if (!parsed)
    return error(
      'date',
      `La fecha "${shown(rawDate)}" no está en ${mapping.dateFormat}.`,
    );
  let time = parsed.time;
  if (fields.time) {
    const rawTime = readPath(raw, fields.time);
    time =
      parseTime(asText(rawTime)) ??
      parseDate(rawTime, 'ISO', timeZone)?.time ??
      null;
    if (!time)
      return error('time', `La hora "${shown(rawTime)}" no se entiende.`);
  }
  if (!time) return error('time', 'No trae la hora de la cita.');

  const item: MappedAppointment = {
    externalId,
    patient: { document, name },
    professionalKey,
    date: parsed.date,
    time,
  };
  const documentType = read(fields.documentType);
  if (documentType) item.patient.documentType = documentType;
  const serviceKey = read(fields.serviceKey);
  if (serviceKey) item.serviceKey = serviceKey;
  const procedure = read(fields.procedure);
  if (procedure) item.procedure = procedure;
  const cups = read(fields.cups);
  if (cups) item.cups = cups;
  if (status === 'CANCELLED') item.status = 'CANCELLED';
  return { kind: 'ok', item };
}

/** Para "Probar": los datos del paciente tapados. */
export function maskedPreview(item: MappedAppointment): MappedAppointment {
  const doc = item.patient.document;
  const document =
    doc.length <= 4
      ? '*'.repeat(doc.length)
      : `${doc.slice(0, 2)}${'*'.repeat(doc.length - 4)}${doc.slice(-2)}`;
  const name = item.patient.name
    .split(/\s+/)
    .map((w) => (w ? `${w[0]}***` : w))
    .join(' ');
  return { ...item, patient: { ...item.patient, document, name } };
}

/**
 * Regla 3: si con esta respuesta desaparecería MÁS de la mitad de las citas
 * del día que trajo el conector, se detiene (respuesta rota).
 */
export function looksBroken(existing: number, disappearing: number): boolean {
  return existing > 0 && disappearing * 2 > existing;
}
