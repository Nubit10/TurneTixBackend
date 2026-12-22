/**
 * Las peticiones del conector a SU sistema (SPEC-34, regla 4): http(s)
 * pública (en dev también la propia máquina), sin seguir redirecciones,
 * 30 s como mucho y 20 MB de respuesta como mucho.
 */
import { resolvesToPublic } from '../../helpers/webhook-url';

export const CONNECTOR_TIMEOUT_MS = 30_000;
export const CONNECTOR_MAX_BYTES = 20 * 1024 * 1024;

/** Un fallo que se le muestra al administrador tal cual. */
export class ConnectorFailure extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
}

export interface HttpCall {
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body?: string | null;
  /** El cuerpo va como formulario (OAuth2) en vez de JSON. */
  form?: boolean;
}

export async function callJson(
  call: HttpCall,
  dev: boolean,
): Promise<{ status: number; json: unknown }> {
  let url: URL;
  try {
    url = new URL(call.url);
  } catch {
    throw new ConnectorFailure(`La URL "${call.url}" no es válida.`);
  }
  if (url.protocol !== 'https:' && !(dev && url.protocol === 'http:'))
    throw new ConnectorFailure('La URL tiene que ser https://.');
  if (!(await resolvesToPublic(url.toString(), dev)))
    throw new ConnectorFailure(
      'La URL resuelve a una dirección interna: DigiTurno no la llama.',
    );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONNECTOR_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: call.method,
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'DigiTurno-Conector/1',
        ...(call.body
          ? {
              'Content-Type': call.form
                ? 'application/x-www-form-urlencoded'
                : 'application/json',
            }
          : {}),
        ...call.headers,
      },
      body: call.body ?? undefined,
    });
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => undefined);
      throw new ConnectorFailure(
        `Respondió ${response.status} (redirección): DigiTurno no sigue redirecciones. Pon la URL final.`,
        response.status,
      );
    }
    const text = await readLimited(response);
    if (response.status < 200 || response.status >= 300)
      throw new ConnectorFailure(
        response.status === 401 || response.status === 403
          ? `Respondió ${response.status}: revisa las credenciales.`
          : `Respondió ${response.status}.`,
        response.status,
      );
    try {
      return { status: response.status, json: JSON.parse(text) as unknown };
    } catch {
      throw new ConnectorFailure(
        'La respuesta no es JSON (por ahora solo se lee JSON).',
        response.status,
      );
    }
  } catch (error) {
    if (error instanceof ConnectorFailure) throw error;
    if ((error as Error)?.name === 'AbortError')
      throw new ConnectorFailure(
        `No respondió en ${CONNECTOR_TIMEOUT_MS / 1000} s.`,
      );
    throw new ConnectorFailure(
      `No se pudo conectar: ${(error as Error)?.message ?? String(error)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function readLimited(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? 0);
  if (declared > CONNECTOR_MAX_BYTES) {
    void response.body?.cancel().catch(() => undefined);
    throw new ConnectorFailure('La respuesta pasa de 20 MB.');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > CONNECTOR_MAX_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw new ConnectorFailure('La respuesta pasa de 20 MB.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
