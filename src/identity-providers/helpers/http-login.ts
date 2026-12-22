/**
 * EL "API DE LOGIN" (SPEC-33): manda usuario y contraseña al sistema del
 * negocio y decide con sus reglas. La contraseña solo vive en esta llamada:
 * no se guarda ni se escribe en ningún registro.
 *
 * Regla 3: https y pública (en dev también la propia máquina), sin seguir
 * redirecciones, respuesta de 64 KB como mucho.
 */
import {
  readPath,
  fillTemplate,
} from '../../integrations/connector/helpers/connector-mapping';
import { resolvesToPublic } from '../../integrations/helpers/webhook-url';
import {
  type HttpLoginConfig,
  matches,
  type ProviderSecrets,
  RESPONSE_MAX_BYTES,
} from './provider-config';

export type LoginOutcome =
  /** La contraseña es buena y la cuenta está activa. */
  | {
      result: 'accepted';
      statusCode: number;
      ms: number;
      name: string | null;
      active: boolean | null;
    }
  /** El sistema dijo que no (contraseña mala, cuenta retirada…): 401. */
  | {
      result: 'rejected';
      statusCode: number;
      ms: number;
      name: string | null;
      active: boolean | null;
      reason: string;
    }
  /** No se pudo saber (caído, lento, mal configurado): 503. */
  | {
      result: 'unavailable';
      statusCode: number | null;
      ms: number;
      reason: string;
    };

class Unavailable extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null = null,
  ) {
    super(message);
  }
}

export async function httpLogin(
  config: HttpLoginConfig,
  secrets: ProviderSecrets,
  credentials: { username: string; password: string },
  dev: boolean,
): Promise<LoginOutcome> {
  const started = Date.now();
  const ms = () => Date.now() - started;
  try {
    const url = new URL(config.url);
    if (url.protocol !== 'https:' && !(dev && url.protocol === 'http:'))
      throw new Unavailable('La URL tiene que ser https://.');
    if (!(await resolvesToPublic(url.toString(), dev)))
      throw new Unavailable(
        'La URL resuelve a una dirección interna: DigiTurno no la llama.',
      );

    const values = {
      username: credentials.username,
      password: credentials.password,
    };
    const body = fillTemplate(
      config.body,
      values,
      config.format === 'json' ? 'json' : 'url',
    );
    const { status, text } = await post(url, config, secrets, body);

    if (status >= 300 && status < 400)
      throw new Unavailable(
        `Respondió ${status} (redirección): DigiTurno no sigue redirecciones. Pon la URL final.`,
        status,
      );
    if (status >= 500 || status === 429 || status === 408)
      throw new Unavailable(`Respondió ${status}.`, status);

    if (!config.success.status.includes(status))
      return {
        result: 'rejected',
        statusCode: status,
        ms: ms(),
        name: null,
        active: null,
        reason: `Respondió ${status}: no es un código de éxito.`,
      };

    const needsJson =
      !!config.success.path || !!config.namePath || !!config.active;
    let json: unknown = null;
    if (needsJson) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        throw new Unavailable(
          `Respondió ${status}, pero la respuesta no es JSON: no se pueden leer las reglas.`,
          status,
        );
      }
    }

    const rawName = config.namePath ? readPath(json, config.namePath) : null;
    const name =
      typeof rawName === 'string' && rawName.trim()
        ? rawName.trim().slice(0, 80)
        : null;
    const active = config.active
      ? matches(readPath(json, config.active.path), config.active.equals)
      : null;

    if (
      config.success.path &&
      !matches(readPath(json, config.success.path), config.success.equals!)
    )
      return {
        result: 'rejected',
        statusCode: status,
        ms: ms(),
        name,
        active,
        reason: `${config.success.path} no tiene el valor de éxito.`,
      };
    if (active === false)
      return {
        result: 'rejected',
        statusCode: status,
        ms: ms(),
        name,
        active,
        reason: 'La cuenta no está activa en el sistema del negocio.',
      };
    return { result: 'accepted', statusCode: status, ms: ms(), name, active };
  } catch (error) {
    if (error instanceof Unavailable)
      return {
        result: 'unavailable',
        statusCode: error.statusCode,
        ms: ms(),
        reason: error.message,
      };
    if ((error as Error)?.name === 'AbortError')
      return {
        result: 'unavailable',
        statusCode: null,
        ms: ms(),
        reason: `No respondió en ${config.timeoutMs / 1000} s.`,
      };
    return {
      result: 'unavailable',
      statusCode: null,
      ms: ms(),
      reason: `No se pudo conectar: ${(error as Error)?.message ?? String(error)}`,
    };
  }
}

async function post(
  url: URL,
  config: HttpLoginConfig,
  secrets: ProviderSecrets,
  body: string,
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const response = await fetch(url, {
      method: config.method,
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'DigiTurno-Login/1',
        ...config.headers,
        ...(secrets.headers ?? {}),
        'Content-Type':
          config.format === 'json'
            ? 'application/json'
            : 'application/x-www-form-urlencoded',
      },
      body,
    });
    return { status: response.status, text: await readLimited(response) };
  } finally {
    clearTimeout(timer);
  }
}

async function readLimited(response: Response): Promise<string> {
  const tooBig = () =>
    new Unavailable(
      `La respuesta pasa de ${RESPONSE_MAX_BYTES / 1024} KB.`,
      response.status,
    );
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > RESPONSE_MAX_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    throw tooBig();
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > RESPONSE_MAX_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
