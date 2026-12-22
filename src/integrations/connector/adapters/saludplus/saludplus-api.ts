/**
 * SALUD PLUS (SPEC-40): lo que DigiTurno sabe de su API. Puro.
 *
 * Documentación: https://api-pruebas.saludplus.co/scalar/ (módulos
 * "Salud Plus" y "Citas"; OpenAPI en /scalar/openapi/<modulo>.json).
 */
import { wallClockOf } from '../../../../appointments/helpers/local-time';
import {
  comparableName,
  type ManualProfessional,
} from '../../../../appointment-imports/helpers/report-catalog';
import { ConnectorFailure } from '../../helpers/connector-http';
import type { MappedAppointment } from '../../helpers/connector-mapping';

/** `local` solo existe en dev, con SALUDPLUS_DEV_URL (servidor que lo imita). */
export const SALUDPLUS_ENVIRONMENTS = [
  'pruebas',
  'preprod',
  'produccion',
  'local',
] as const;
export type SaludPlusEnvironment = (typeof SALUDPLUS_ENVIRONMENTS)[number];

/** Regla 1: URL fijas por ambiente; nadie escribe una URL. */
export const SALUDPLUS_URLS: Record<
  Exclude<SaludPlusEnvironment, 'local'>,
  string
> = {
  pruebas: 'https://api-pruebas.saludplus.co',
  preprod: 'https://api-preprod.saludplus.co',
  produccion: 'https://api.saludplus.co',
};

export interface SaludPlusSettings {
  environment: SaludPlusEnvironment;
  clientId: string;
  /** Null: la institución por defecto del cliente. */
  idInstitucion: number | null;
}

export const TOKEN_PATH = '/api/auth/token';
export const RANGE_PATH = '/api/citas/asignar-citas/citas-rango';
export const DETAIL_PATH = '/api/citas/asignar-citas/detalle';
/** Máximo de su API. */
export const PAGE_SIZE = 500;

/** Una cita de `citas-rango` (sin paciente: lo dice su documentación). */
export interface SaludPlusCita {
  idCita: number;
  fechaHoraInicio: string;
  estado: string;
  idUsuario: number;
  profesional: string;
  consulta?: string | null;
  idProcedimiento?: string | null;
}

export interface SaludPlusPatient {
  document: string;
  name: string;
}

/**
 * Su sobre: `{ isSuccessful, isError, errorMessage, messages, meta, result }`.
 * Devuelve el sobre si salió bien; si no, un fallo con su mensaje.
 */
export function readEnvelope(json: unknown, what: string) {
  if (!json || typeof json !== 'object')
    throw new ConnectorFailure(`Salud Plus respondió algo raro al ${what}.`);
  const env = json as {
    isSuccessful?: boolean;
    isError?: boolean;
    errorMessage?: string | null;
    messages?: unknown;
    meta?: { hasNextPage?: boolean } | null;
    result?: unknown;
  };
  if (env.isError === true || env.isSuccessful === false) {
    const extra = Array.isArray(env.messages)
      ? env.messages.filter((m) => typeof m === 'string').join(' ')
      : '';
    const message = (env.errorMessage || extra || 'sin detalle').slice(0, 300);
    throw new ConnectorFailure(`Salud Plus no pudo ${what}: ${message}`);
  }
  return env;
}

/** D3: Admisionada sigue programada; Incumplida no se toca. */
export function statusOf(
  estado: unknown,
): 'SCHEDULED' | 'CANCELLED' | 'IGNORE' {
  const e = typeof estado === 'string' ? comparableName(estado) : '';
  if (e === 'CANCELADA') return 'CANCELLED';
  if (e === 'ASIGNADA' || e === 'ADMISIONADA') return 'SCHEDULED';
  return 'IGNORE';
}

const LOCAL_SHAPE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/;
const ZONED = /(Z|[+-]\d{2}:?\d{2})$/i;

/**
 * `fechaHoraInicio`: sin zona es la hora del negocio; con zona (`Z` u
 * offset) se pasa a la hora del negocio. Null si no se entiende.
 */
export function wallClockOfCita(
  raw: unknown,
  timeZone: string,
): { date: string; time: string } | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (ZONED.test(value)) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) return null;
    const wall = wallClockOf(instant, timeZone);
    return { date: wall.date, time: wall.time.slice(0, 5) };
  }
  const m = LOCAL_SHAPE.exec(value);
  if (!m) return null;
  const [, date, hh, mm] = m;
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  return { date, time: `${hh}:${mm}` };
}

export const externalIdOf = (idCita: number | string) => `sp-${idCita}`;

/** D2 (v2): el único médico ACTIVO con el mismo nombre, o null. */
export function professionalByName(
  name: string,
  professionals: readonly ManualProfessional[],
): string | null {
  const wanted = comparableName(name ?? '');
  if (!wanted) return null;
  const equal = professionals.filter(
    (p) => p.isActive && comparableName(p.name) === wanted,
  );
  return equal.length === 1 ? equal[0].id : null;
}

/** Lo que trae `detalle`: documento y nombre, o null si falta alguno. */
export function patientOf(result: unknown): SaludPlusPatient | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { documentoPaciente?: unknown; nombrePaciente?: unknown };
  const document =
    typeof r.documentoPaciente === 'string' ||
    typeof r.documentoPaciente === 'number'
      ? String(r.documentoPaciente).trim()
      : '';
  const name =
    typeof r.nombrePaciente === 'string'
      ? r.nombrePaciente.replace(/\s+/g, ' ').trim()
      : '';
  return document && name ? { document, name } : null;
}

const clip = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Una cita suya en la forma de `appointment.upsert`. */
export function toAppointment(
  cita: SaludPlusCita,
  when: { date: string; time: string },
  patient: SaludPlusPatient,
  professionalId: string,
  status: 'SCHEDULED' | 'CANCELLED',
): MappedAppointment {
  const procedure = clip(cita.consulta, 200);
  const cups = clip(cita.idProcedimiento, 20);
  return {
    externalId: externalIdOf(cita.idCita),
    patient: { document: patient.document, name: patient.name.slice(0, 80) },
    professionalId,
    date: when.date,
    time: when.time,
    ...(status === 'CANCELLED' ? { status } : {}),
    ...(procedure ? { procedure } : {}),
    ...(cups ? { cups } : {}),
  };
}
