/**
 * LA CONFIGURACIÓN DEL CONECTOR (SPEC-34): cómo entrar, qué pedir y cómo
 * leer la agenda del sistema del negocio. Puro: valida y limpia lo que llega
 * del panel. Nada se ignora en silencio: una llave que no existe es un 400.
 */

import { ADAPTERS, type AdapterKind } from '../adapters/agenda-adapter';
import {
  SALUDPLUS_ENVIRONMENTS,
  type SaludPlusSettings,
} from '../adapters/saludplus/saludplus-api';

export const AUTH_TYPES = [
  'none',
  'basic',
  'bearer',
  'header',
  'login',
  'oauth2',
] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export const DATE_FORMATS = [
  'YYYY-MM-DD',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'DD-MM-YYYY',
  'YYYYMMDD',
  'ISO',
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export const STATUS_VALUES = ['SCHEDULED', 'CANCELLED', 'IGNORE'] as const;
export type MappedStatus = (typeof STATUS_VALUES)[number];

export interface ConnectorAuth {
  type: AuthType;
  /** basic y login. */
  username?: string;
  /** header: el nombre de la cabecera (p. ej. `X-Api-Key`). */
  headerName?: string;
  /** login: a dónde se hace el POST y con qué cuerpo (plantilla JSON). */
  loginUrl?: string;
  loginBody?: string;
  /** login: dónde viene el token en la respuesta (`$.token`). */
  tokenPath?: string;
  /** login: minutos que se usa el token antes de pedir otro. */
  tokenTtlMinutes?: number;
  /** oauth2 (client credentials). */
  tokenUrl?: string;
  clientId?: string;
  scope?: string;
}

/** Lo secreto: se guarda cifrado y nunca vuelve al panel. */
export interface ConnectorSecrets {
  password?: string;
  token?: string;
  headerValue?: string;
  clientSecret?: string;
}

export interface ConnectorPagination {
  type: 'none' | 'page' | 'cursor';
  /** page: el número de la primera página (0 o 1). */
  startAt: number;
  /** cursor: dónde viene el siguiente cursor en la respuesta. */
  cursorPath: string | null;
  maxPages: number;
}

export interface ConnectorRequest {
  method: 'GET' | 'POST';
  /** Con marcadores: `{{date}}`, `{{dateFormatted}}`, `{{page}}`, `{{cursor}}` y las variables. */
  url: string;
  headers: Record<string, string>;
  body: string | null;
  variables: Record<string, string>;
  pagination: ConnectorPagination;
}

export interface ConnectorFields {
  externalId: string;
  patientDocument: string;
  patientName: string;
  documentType: string | null;
  professionalKey: string;
  serviceKey: string | null;
  date: string;
  /** Null solo con `dateFormat: 'ISO'` (la hora sale de la misma fecha). */
  time: string | null;
  status: string | null;
  procedure: string | null;
  cups: string | null;
}

export interface ConnectorMapping {
  listPath: string;
  fields: ConnectorFields;
  dateFormat: DateFormat;
  /** Su valor (en mayúsculas) → qué hace DigiTurno. Lo que falta = SCHEDULED. */
  statusMap: Record<string, MappedStatus>;
}

export interface ConnectorSchedule {
  everyMinutes: number;
  /** Hora local del negocio, HH:MM. */
  from: string;
  to: string;
  days: 'today' | 'todayAndTomorrow';
}

export interface ConnectorConfig {
  /** SPEC-40: qué adaptador (por defecto `generic`, el de SPEC-34). */
  adapter: AdapterKind;
  integrationId: string;
  isActive: boolean;
  /** Solo `generic`. */
  auth: ConnectorAuth | null;
  request: ConnectorRequest | null;
  mapping: ConnectorMapping | null;
  /** Solo `saludplus`. */
  saludplus: SaludPlusSettings | null;
  schedule: ConnectorSchedule;
}

export class ConfigProblem extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

const RESERVED_VARIABLES = new Set([
  'date',
  'dateFormatted',
  'page',
  'cursor',
  'username',
  'password',
  'token',
]);
const PATH_SHAPE = /^\$(\.[A-Za-z_][\w-]*|\[\d+\])*$/;
const TIME_SHAPE = /^([01]\d|2[0-3]):[0-5]\d$/;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
]);

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function onlyKeys(obj: Obj, allowed: readonly string[], prefix: string) {
  for (const key of Object.keys(obj))
    if (!allowed.includes(key))
      throw new ConfigProblem(
        `${prefix}${key}`,
        `"${prefix}${key}" no es un campo del conector.`,
      );
}

function obj(v: unknown, field: string): Obj {
  if (!isObj(v))
    throw new ConfigProblem(field, `Falta "${field}" (un objeto).`);
  return v;
}

function text(
  v: unknown,
  field: string,
  { required = true, max = 500 } = {},
): string | null {
  if (v === undefined || v === null || v === '') {
    if (required) throw new ConfigProblem(field, `Falta "${field}".`);
    return null;
  }
  if (typeof v !== 'string')
    throw new ConfigProblem(field, `"${field}" tiene que ser texto.`);
  const t = v.trim();
  if (!t && required) throw new ConfigProblem(field, `Falta "${field}".`);
  if (t.length > max)
    throw new ConfigProblem(
      field,
      `"${field}" puede tener como mucho ${max} caracteres.`,
    );
  return t || null;
}

function int(
  v: unknown,
  field: string,
  min: number,
  max: number,
  fallback?: number,
): number {
  if ((v === undefined || v === null) && fallback !== undefined)
    return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new ConfigProblem(
      field,
      `"${field}" tiene que ser un número entero entre ${min} y ${max}.`,
    );
  return v;
}

function oneOf<T extends string>(
  v: unknown,
  options: readonly T[],
  field: string,
  fallback?: T,
): T {
  if ((v === undefined || v === null) && fallback !== undefined)
    return fallback;
  if (typeof v !== 'string' || !options.includes(v as T))
    throw new ConfigProblem(field, `"${field}" va como ${options.join(', ')}.`);
  return v as T;
}

function path(v: unknown, field: string, required = true): string | null {
  const t = text(v, field, { required, max: 200 });
  if (t !== null && !PATH_SHAPE.test(t))
    throw new ConfigProblem(
      field,
      `"${field}" va como una ruta JSON: $.data.citas, $.paciente.documento o $.items[0].id.`,
    );
  return t;
}

/** La URL con marcadores: http(s) y sin usuario en ella (lo demás, al llamar). */
function urlTemplate(v: unknown, field: string): string {
  const t = text(v, field, { max: 1000 })!;
  const probe = t.replace(/\{\{\s*[\w]+\s*\}\}/g, 'x');
  let url: URL;
  try {
    url = new URL(probe);
  } catch {
    throw new ConfigProblem(field, `"${field}" no es una URL válida.`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new ConfigProblem(
      field,
      `"${field}" tiene que empezar con https://.`,
    );
  if (url.username || url.password)
    throw new ConfigProblem(
      field,
      `"${field}" no puede llevar usuario ni contraseña: van en las credenciales.`,
    );
  return t;
}

function stringMap(
  v: unknown,
  field: string,
  check: (key: string) => string | null,
  maxEntries = 20,
): Record<string, string> {
  if (v === undefined || v === null) return {};
  const map = obj(v, field);
  const entries = Object.entries(map);
  if (entries.length > maxEntries)
    throw new ConfigProblem(field, `Como mucho ${maxEntries} en "${field}".`);
  const out: Record<string, string> = {};
  for (const [key, value] of entries) {
    const problem = check(key);
    if (problem) throw new ConfigProblem(`${field}.${key}`, problem);
    out[key] = text(value, `${field}.${key}`, { max: 1000 }) ?? '';
  }
  return out;
}

function cleanAuth(v: unknown): ConnectorAuth {
  const a = obj(v, 'auth');
  onlyKeys(
    a,
    [
      'type',
      'username',
      'headerName',
      'loginUrl',
      'loginBody',
      'tokenPath',
      'tokenTtlMinutes',
      'tokenUrl',
      'clientId',
      'scope',
    ],
    'auth.',
  );
  const type = oneOf(a.type, AUTH_TYPES, 'auth.type');
  const out: ConnectorAuth = { type };
  if (type === 'basic')
    out.username = text(a.username, 'auth.username', { max: 200 })!;
  if (type === 'header') {
    const name = text(a.headerName, 'auth.headerName', { max: 64 })!;
    if (!HEADER_NAME.test(name))
      throw new ConfigProblem(
        'auth.headerName',
        'Ese nombre de cabecera no es válido.',
      );
    out.headerName = name;
  }
  if (type === 'login') {
    out.username = text(a.username, 'auth.username', { max: 200 })!;
    out.loginUrl = urlTemplate(a.loginUrl, 'auth.loginUrl');
    out.loginBody = text(a.loginBody, 'auth.loginBody', { max: 2000 })!;
    out.tokenPath = path(a.tokenPath, 'auth.tokenPath')!;
    out.tokenTtlMinutes = int(
      a.tokenTtlMinutes,
      'auth.tokenTtlMinutes',
      1,
      1440,
      30,
    );
  }
  if (type === 'oauth2') {
    out.tokenUrl = urlTemplate(a.tokenUrl, 'auth.tokenUrl');
    out.clientId = text(a.clientId, 'auth.clientId', { max: 300 })!;
    const scope = text(a.scope, 'auth.scope', { required: false, max: 300 });
    if (scope) out.scope = scope;
  }
  return out;
}

/** Los secretos que manda el panel; los que faltan, se conservan. */
export function cleanSecrets(v: unknown): ConnectorSecrets | null {
  if (v === undefined || v === null) return null;
  const s = obj(v, 'secrets');
  onlyKeys(s, ['password', 'token', 'headerValue', 'clientSecret'], 'secrets.');
  const out: ConnectorSecrets = {};
  for (const key of [
    'password',
    'token',
    'headerValue',
    'clientSecret',
  ] as const) {
    const value = text(s[key], `secrets.${key}`, {
      required: false,
      max: 4000,
    });
    if (value !== null) out[key] = value;
  }
  return out;
}

/** El secreto que necesita cada tipo de credencial. */
export function missingSecret(
  config: Pick<ConnectorConfig, 'adapter' | 'auth'>,
  secrets: ConnectorSecrets,
): string | null {
  if (config.adapter === 'saludplus')
    return secrets.clientSecret ? null : 'secrets.clientSecret';
  const auth = config.auth as ConnectorAuth;
  const need: Partial<Record<AuthType, keyof ConnectorSecrets>> = {
    basic: 'password',
    login: 'password',
    bearer: 'token',
    header: 'headerValue',
    oauth2: 'clientSecret',
  };
  const key = need[auth.type];
  return key && !secrets[key] ? `secrets.${key}` : null;
}

function cleanRequest(v: unknown): ConnectorRequest {
  const r = obj(v, 'request');
  onlyKeys(
    r,
    ['method', 'url', 'headers', 'body', 'variables', 'pagination'],
    'request.',
  );
  const method = oneOf(
    r.method,
    ['GET', 'POST'] as const,
    'request.method',
    'GET',
  );
  const url = urlTemplate(r.url, 'request.url');
  const headers = stringMap(r.headers, 'request.headers', (key) =>
    !HEADER_NAME.test(key)
      ? 'Ese nombre de cabecera no es válido.'
      : FORBIDDEN_HEADERS.has(key.toLowerCase())
        ? `La cabecera "${key}" la pone DigiTurno.`
        : null,
  );
  const variables = stringMap(r.variables, 'request.variables', (key) =>
    !/^[A-Za-z]\w{0,30}$/.test(key)
      ? 'El nombre de la variable va con letras, números y _.'
      : RESERVED_VARIABLES.has(key)
        ? `"${key}" lo pone DigiTurno.`
        : null,
  );
  const body =
    method === 'POST'
      ? text(r.body, 'request.body', { required: false, max: 4000 })
      : r.body === undefined || r.body === null || r.body === ''
        ? null
        : (() => {
            throw new ConfigProblem(
              'request.body',
              'Una petición GET no lleva cuerpo.',
            );
          })();
  const p =
    r.pagination === undefined || r.pagination === null
      ? {}
      : obj(r.pagination, 'request.pagination');
  onlyKeys(
    p,
    ['type', 'startAt', 'cursorPath', 'maxPages'],
    'request.pagination.',
  );
  const type = oneOf(
    p.type,
    ['none', 'page', 'cursor'] as const,
    'request.pagination.type',
    'none',
  );
  const pagination: ConnectorPagination = {
    type,
    startAt:
      type === 'page'
        ? int(p.startAt, 'request.pagination.startAt', 0, 1, 1)
        : 0,
    cursorPath:
      type === 'cursor'
        ? path(p.cursorPath, 'request.pagination.cursorPath')
        : null,
    maxPages:
      type === 'none'
        ? 1
        : int(p.maxPages, 'request.pagination.maxPages', 1, 50, 20),
  };
  const all = `${url} ${body ?? ''}`;
  if (type === 'page' && !/\{\{\s*page\s*\}\}/.test(all))
    throw new ConfigProblem(
      'request.url',
      'Con paginación por página, pon {{page}} en la URL o en el cuerpo.',
    );
  if (type === 'cursor' && !/\{\{\s*cursor\s*\}\}/.test(all))
    throw new ConfigProblem(
      'request.url',
      'Con paginación por cursor, pon {{cursor}} en la URL o en el cuerpo.',
    );
  return { method, url, headers, body, variables, pagination };
}

const FIELD_KEYS = [
  'externalId',
  'patientDocument',
  'patientName',
  'documentType',
  'professionalKey',
  'serviceKey',
  'date',
  'time',
  'status',
  'procedure',
  'cups',
] as const;
const REQUIRED_FIELDS = new Set([
  'externalId',
  'patientDocument',
  'patientName',
  'professionalKey',
  'date',
]);

function cleanMapping(v: unknown): ConnectorMapping {
  const m = obj(v, 'mapping');
  onlyKeys(m, ['listPath', 'fields', 'dateFormat', 'statusMap'], 'mapping.');
  const listPath = path(m.listPath, 'mapping.listPath')!;
  const f = obj(m.fields, 'mapping.fields');
  onlyKeys(f, FIELD_KEYS, 'mapping.fields.');
  const dateFormat = oneOf(
    m.dateFormat,
    DATE_FORMATS,
    'mapping.dateFormat',
    'YYYY-MM-DD',
  );
  const fields = Object.fromEntries(
    FIELD_KEYS.map((key) => [
      key,
      path(
        f[key],
        `mapping.fields.${key}`,
        REQUIRED_FIELDS.has(key) || (key === 'time' && dateFormat !== 'ISO'),
      ),
    ]),
  ) as unknown as ConnectorFields;
  const statusMap: Record<string, MappedStatus> = {};
  if (m.statusMap !== undefined && m.statusMap !== null) {
    const map = obj(m.statusMap, 'mapping.statusMap');
    if (Object.keys(map).length > 50)
      throw new ConfigProblem(
        'mapping.statusMap',
        'Como mucho 50 equivalencias.',
      );
    for (const [key, value] of Object.entries(map)) {
      const k = key.trim().toUpperCase();
      if (!k || k.length > 60)
        throw new ConfigProblem(
          'mapping.statusMap',
          'Una equivalencia de estado está vacía o es muy larga.',
        );
      statusMap[k] = oneOf(value, STATUS_VALUES, `mapping.statusMap.${key}`);
    }
  }
  if (Object.keys(statusMap).length && !fields.status)
    throw new ConfigProblem(
      'mapping.fields.status',
      'Hay equivalencias de estado: indica dónde viene el estado.',
    );
  return { listPath, fields, dateFormat, statusMap };
}

function cleanSchedule(v: unknown): ConnectorSchedule {
  const s = v === undefined || v === null ? {} : obj(v, 'schedule');
  onlyKeys(s, ['everyMinutes', 'from', 'to', 'days'], 'schedule.');
  const from = text(s.from ?? '06:00', 'schedule.from', { max: 5 })!;
  const to = text(s.to ?? '20:00', 'schedule.to', { max: 5 })!;
  for (const [field, value] of [
    ['schedule.from', from],
    ['schedule.to', to],
  ] as const)
    if (!TIME_SHAPE.test(value))
      throw new ConfigProblem(field, `"${field}" va como HH:MM (24 horas).`);
  if (from >= to)
    throw new ConfigProblem(
      'schedule.to',
      'La hora final tiene que ser después de la inicial.',
    );
  return {
    everyMinutes: int(s.everyMinutes, 'schedule.everyMinutes', 5, 60, 10),
    from,
    to,
    days: oneOf(
      s.days,
      ['today', 'todayAndTomorrow'] as const,
      'schedule.days',
      'today',
    ),
  };
}

/** Todo el conector, limpio; `ConfigProblem` con el campo si algo no sirve. */
function cleanSaludPlus(v: unknown): SaludPlusSettings {
  const sp = obj(v, 'saludplus');
  onlyKeys(sp, ['environment', 'clientId', 'idInstitucion'], 'saludplus.');
  const environment = oneOf(
    sp.environment,
    SALUDPLUS_ENVIRONMENTS,
    'saludplus.environment',
  );
  const clientId = text(sp.clientId, 'saludplus.clientId', { max: 200 })!;
  const idInstitucion =
    sp.idInstitucion === undefined || sp.idInstitucion === null
      ? null
      : int(sp.idInstitucion, 'saludplus.idInstitucion', 1, 2_147_483_647);
  return { environment, clientId, idInstitucion };
}

export function cleanConfig(input: unknown): {
  config: ConnectorConfig;
  secrets: ConnectorSecrets | null;
} {
  const c = obj(input, 'conector');
  const adapter =
    c.adapter === undefined || c.adapter === null
      ? 'generic'
      : oneOf(c.adapter, ADAPTERS, 'adapter');
  onlyKeys(
    c,
    adapter === 'saludplus'
      ? [
          'adapter',
          'integrationId',
          'isActive',
          'saludplus',
          'secrets',
          'schedule',
        ]
      : [
          'adapter',
          'integrationId',
          'isActive',
          'auth',
          'secrets',
          'request',
          'mapping',
          'schedule',
        ],
    '',
  );
  const integrationId = text(c.integrationId, 'integrationId', { max: 36 })!;
  if (!UUID.test(integrationId))
    throw new ConfigProblem(
      'integrationId',
      'Elige la conexión (SPEC-32) a la que pertenece.',
    );
  if (c.isActive !== undefined && typeof c.isActive !== 'boolean')
    throw new ConfigProblem(
      'isActive',
      '"isActive" tiene que ser verdadero o falso.',
    );
  const secrets = cleanSecrets(c.secrets);
  if (adapter === 'saludplus') {
    const extra = Object.keys(secrets ?? {}).find((k) => k !== 'clientSecret');
    if (extra)
      throw new ConfigProblem(
        `secrets.${extra}`,
        'Salud Plus solo necesita "secrets.clientSecret".',
      );
    return {
      config: {
        adapter,
        integrationId,
        isActive: c.isActive ?? false,
        auth: null,
        request: null,
        mapping: null,
        saludplus: cleanSaludPlus(c.saludplus),
        schedule: cleanSchedule(c.schedule),
      },
      secrets,
    };
  }
  return {
    config: {
      adapter,
      integrationId,
      isActive: c.isActive ?? false,
      auth: cleanAuth(c.auth),
      request: cleanRequest(c.request),
      mapping: cleanMapping(c.mapping),
      saludplus: null,
      schedule: cleanSchedule(c.schedule),
    },
    secrets,
  };
}

/** Si a esta hora del negocio le toca sincronizar (regla del calendario). */
export function isDue(
  schedule: ConnectorSchedule,
  localTime: string,
  lastRunAt: Date | null,
  now: number,
): boolean {
  if (localTime < schedule.from || localTime > schedule.to) return false;
  if (!lastRunAt) return true;
  // Un minuto de tolerancia: el ciclo corre cada minuto y no siempre en el segundo 0.
  return now - lastRunAt.getTime() >= (schedule.everyMinutes * 60 - 30) * 1000;
}
