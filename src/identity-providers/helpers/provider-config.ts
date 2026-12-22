/**
 * LA CONFIGURACIÓN DEL "API DE LOGIN" (SPEC-33). Puro: valida lo que manda el
 * panel campo a campo (400 con `field`) y decide si una respuesta del sistema
 * del negocio dice "sí, la contraseña es correcta".
 */
import { IdentityProviderKind } from '../interfaces/identity-provider-kind';

/** Un valor esperado: uno solo o una lista de valores que sirven. */
export type Expected =
  string | number | boolean | (string | number | boolean)[];

export interface HttpLoginConfig {
  url: string;
  method: 'POST';
  /** Cómo va el cuerpo: JSON o formulario. */
  format: 'json' | 'form';
  /** Plantilla con `{{username}}` y `{{password}}`. */
  body: string;
  /** Cabeceras fijas sin secreto (las que llevan llave, en los secretos). */
  headers: Record<string, string>;
  /** Éxito: uno de estos códigos y, si hay ruta, que valga lo esperado. */
  success: {
    status: number[];
    path: string | null;
    equals: Expected | null;
  };
  /** Ruta al nombre completo, para actualizar el de la cuenta. */
  namePath: string | null;
  /** Ruta al estado de la cuenta y el valor (o valores) de "activa". */
  active: { path: string; equals: Expected } | null;
  timeoutMs: number;
}

/** Lo que se guarda cifrado: cabeceras con llaves. */
export interface ProviderSecrets {
  headers?: Record<string, string>;
}

export interface CleanProvider {
  kind: IdentityProviderKind;
  displayName: string;
  isActive: boolean;
  config: HttpLoginConfig;
  /** null = no vino: se conservan los guardados. */
  secrets: ProviderSecrets | null;
}

export const DEFAULT_TIMEOUT_MS = 8_000;
export const MAX_TIMEOUT_MS = 15_000;
export const RESPONSE_MAX_BYTES = 64 * 1024;

export class ProviderConfigProblem extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

const PATH_SHAPE = /^\$(\.[A-Za-z_][\w-]*|\[\d+\])*$/;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'content-type',
]);
const PLACEHOLDERS = ['username', 'password'];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const problem = (field: string, message: string) =>
  new ProviderConfigProblem(field, message);

function onlyKeys(o: Obj, allowed: readonly string[], prefix: string) {
  for (const key of Object.keys(o))
    if (!allowed.includes(key))
      throw problem(
        `${prefix}${key}`,
        `"${prefix}${key}" no es un campo del inicio de sesión.`,
      );
}

function text(
  v: unknown,
  field: string,
  { required = true, max = 500 } = {},
): string | null {
  if (v === undefined || v === null || v === '') {
    if (required) throw problem(field, `Falta "${field}".`);
    return null;
  }
  if (typeof v !== 'string')
    throw problem(field, `"${field}" tiene que ser texto.`);
  const t = v.trim();
  if (!t && required) throw problem(field, `Falta "${field}".`);
  if (t.length > max)
    throw problem(
      field,
      `"${field}" puede tener como mucho ${max} caracteres.`,
    );
  return t || null;
}

function path(v: unknown, field: string, required: boolean): string | null {
  const t = text(v, field, { required, max: 200 });
  if (t !== null && !PATH_SHAPE.test(t))
    throw problem(
      field,
      `"${field}" va como una ruta JSON: $.ok, $.data.nombre o $.items[0].estado.`,
    );
  return t;
}

function expected(v: unknown, field: string): Expected {
  const primitive = (x: unknown) =>
    (typeof x === 'string' && x.length <= 200) ||
    typeof x === 'boolean' ||
    (typeof x === 'number' && Number.isFinite(x));
  if (primitive(v)) return v as Expected;
  if (Array.isArray(v) && v.length > 0 && v.length <= 20 && v.every(primitive))
    return v as Expected;
  throw problem(
    field,
    `"${field}" va como un valor (true, "ACTIVO", 1) o una lista de valores.`,
  );
}

function headerMap(v: unknown, field: string): Record<string, string> {
  if (v === undefined || v === null) return {};
  if (!isObj(v)) throw problem(field, `"${field}" tiene que ser un objeto.`);
  const entries = Object.entries(v);
  if (entries.length > 20)
    throw problem(field, `Como mucho 20 cabeceras en "${field}".`);
  const out: Record<string, string> = {};
  for (const [name, value] of entries) {
    if (!HEADER_NAME.test(name))
      throw problem(`${field}.${name}`, 'Ese nombre de cabecera no es válido.');
    if (FORBIDDEN_HEADERS.has(name.toLowerCase()))
      throw problem(
        `${field}.${name}`,
        `La cabecera "${name}" la pone DigiTurno.`,
      );
    if (value === null || value === '') {
      out[name] = '';
      continue;
    }
    out[name] = text(value, `${field}.${name}`, { max: 1000 })!;
  }
  return out;
}

function url(v: unknown, field: string): string {
  const t = text(v, field, { max: 1000 })!;
  let parsed: URL;
  try {
    parsed = new URL(t);
  } catch {
    throw problem(field, `"${field}" no es una URL válida.`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    throw problem(field, `"${field}" tiene que empezar con https://.`);
  if (parsed.username || parsed.password)
    throw problem(field, `"${field}" no puede llevar usuario ni contraseña.`);
  return t;
}

/** Los marcadores `{{x}}` de una plantilla. */
export function placeholdersOf(template: string): string[] {
  return [...template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);
}

function cleanConfig(v: unknown): HttpLoginConfig {
  if (!isObj(v)) throw problem('config', 'Falta "config" (un objeto).');
  onlyKeys(
    v,
    [
      'url',
      'method',
      'format',
      'body',
      'headers',
      'success',
      'namePath',
      'active',
      'timeoutMs',
    ],
    'config.',
  );
  if (v.method !== undefined && v.method !== 'POST')
    throw problem('config.method', '"config.method" va como POST.');
  const format = v.format ?? 'json';
  if (format !== 'json' && format !== 'form')
    throw problem('config.format', '"config.format" va como json o form.');

  const body = text(v.body, 'config.body', { max: 2000 })!;
  const found = placeholdersOf(body);
  const unknown = found.find((n) => !PLACEHOLDERS.includes(n));
  if (unknown)
    throw problem(
      'config.body',
      `No sé qué poner en {{${unknown}}}: el cuerpo solo admite {{username}} y {{password}}.`,
    );
  for (const needed of PLACEHOLDERS)
    if (!found.includes(needed))
      throw problem('config.body', `El cuerpo tiene que llevar {{${needed}}}.`);
  if (format === 'json') {
    try {
      JSON.parse(body.replace(/\{\{\s*\w+\s*\}\}/g, 'x'));
    } catch {
      throw problem(
        'config.body',
        'El cuerpo no es JSON válido (con los marcadores entre comillas: "{{username}}").',
      );
    }
  }

  const headers = headerMap(v.headers, 'config.headers');
  for (const [name, value] of Object.entries(headers))
    if (!value) delete headers[name];

  if (!isObj(v.success))
    throw problem('config.success', 'Falta "config.success" (un objeto).');
  onlyKeys(v.success, ['status', 'path', 'equals'], 'config.success.');
  const statusRaw = v.success.status ?? [200];
  const status = Array.isArray(statusRaw) ? statusRaw : [statusRaw];
  if (
    !status.length ||
    status.length > 10 ||
    !status.every(
      (s) =>
        typeof s === 'number' && Number.isInteger(s) && s >= 200 && s < 300,
    )
  )
    throw problem(
      'config.success.status',
      '"config.success.status" va como uno o varios códigos 2xx (200, 201…).',
    );
  const successPath = path(v.success.path, 'config.success.path', false);
  let equals: Expected | null = null;
  if (successPath) {
    if (v.success.equals === undefined || v.success.equals === null)
      throw problem(
        'config.success.equals',
        'Falta "config.success.equals": el valor que dice que entró (por ejemplo true).',
      );
    equals = expected(v.success.equals, 'config.success.equals');
  }

  const namePath = path(v.namePath, 'config.namePath', false);

  let active: HttpLoginConfig['active'] = null;
  if (v.active !== undefined && v.active !== null) {
    if (!isObj(v.active))
      throw problem(
        'config.active',
        '"config.active" tiene que ser un objeto.',
      );
    onlyKeys(v.active, ['path', 'equals'], 'config.active.');
    active = {
      path: path(v.active.path, 'config.active.path', true)!,
      equals: expected(v.active.equals, 'config.active.equals'),
    };
  }

  const timeoutMs = v.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1000 ||
    timeoutMs > MAX_TIMEOUT_MS
  )
    throw problem(
      'config.timeoutMs',
      `"config.timeoutMs" va entre 1000 y ${MAX_TIMEOUT_MS} (milisegundos).`,
    );

  return {
    url: url(v.url, 'config.url'),
    method: 'POST',
    format,
    body,
    headers,
    success: {
      status: [...new Set(status as number[])],
      path: successPath,
      equals,
    },
    namePath,
    active,
    timeoutMs,
  };
}

/** `PUT /identity-provider`: todo el cuerpo validado. */
export function cleanProvider(input: unknown): CleanProvider {
  if (!isObj(input))
    throw problem('body', 'El cuerpo tiene que ser un objeto.');
  onlyKeys(input, ['kind', 'displayName', 'config', 'secrets', 'isActive'], '');
  const kind = input.kind ?? IdentityProviderKind.HTTP_LOGIN;
  if (kind !== IdentityProviderKind.HTTP_LOGIN)
    throw problem('kind', '"kind" va como HTTP_LOGIN (por ahora el único).');
  const displayName = text(input.displayName, 'displayName', { max: 60 })!;
  if (input.isActive !== undefined && typeof input.isActive !== 'boolean')
    throw problem('isActive', '"isActive" tiene que ser verdadero o falso.');

  let secrets: ProviderSecrets | null = null;
  if (input.secrets !== undefined && input.secrets !== null) {
    if (!isObj(input.secrets))
      throw problem('secrets', '"secrets" tiene que ser un objeto.');
    onlyKeys(input.secrets, ['headers'], 'secrets.');
    secrets = { headers: headerMap(input.secrets.headers, 'secrets.headers') };
  }

  return {
    kind,
    displayName,
    isActive: input.isActive ?? true,
    config: cleanConfig(input.config),
    secrets,
  };
}

/**
 * Junta los secretos guardados con los que llegan: una cabecera con valor la
 * pone o reemplaza; una vacía la quita; las que no vengan, se conservan.
 */
export function mergeSecrets(
  saved: ProviderSecrets,
  incoming: ProviderSecrets | null,
): ProviderSecrets {
  const headers = { ...(saved.headers ?? {}) };
  for (const [name, value] of Object.entries(incoming?.headers ?? {})) {
    for (const existing of Object.keys(headers))
      if (existing.toLowerCase() === name.toLowerCase())
        delete headers[existing];
    if (value) headers[name] = value;
  }
  return { headers };
}

/** ¿El valor leído es (uno de) el esperado? Texto sin importar mayúsculas. */
export function matches(found: unknown, wanted: Expected): boolean {
  const list = Array.isArray(wanted) ? wanted : [wanted];
  return list.some((w) => {
    if (found === w) return true;
    if (
      typeof w === 'string' &&
      (typeof found === 'string' ||
        typeof found === 'number' ||
        typeof found === 'boolean')
    )
      return String(found).trim().toLowerCase() === w.trim().toLowerCase();
    if (typeof w !== 'string' && typeof found === 'string')
      return found.trim().toLowerCase() === String(w).toLowerCase();
    return false;
  });
}
