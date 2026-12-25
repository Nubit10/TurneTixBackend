/**
 * Las peticiones del conector a SU sistema (SPEC-34, regla 4): http(s)
 * pública (en dev también la propia máquina) revisada al conectar, sin seguir redirecciones,
 * 30 s como mucho y 20 MB de respuesta como mucho.
 */
import {
  outgoingRequest,
  OutgoingTimeout,
  OutgoingTooBig,
  type OutgoingResponse,
} from '../../../common/helpers/outgoing-request';
import { InternalAddressError } from '../../../common/helpers/private-network';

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
  let response: OutgoingResponse;
  try {
    response = await outgoingRequest({
      method: call.method,
      url,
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
      body: call.body,
      timeoutMs: CONNECTOR_TIMEOUT_MS,
      maxBytes: CONNECTOR_MAX_BYTES,
      allowPrivate: dev,
    });
  } catch (error) {
    if (error instanceof InternalAddressError)
      throw new ConnectorFailure(
        'La URL resuelve a una dirección interna: no se puede usar.',
      );
    if (error instanceof OutgoingTimeout)
      throw new ConnectorFailure(
        `No respondió en ${CONNECTOR_TIMEOUT_MS / 1000} s.`,
      );
    if (error instanceof OutgoingTooBig)
      throw new ConnectorFailure('La respuesta pasa de 20 MB.');
    throw new ConnectorFailure(
      `No se pudo conectar: ${(error as Error)?.message ?? String(error)}`,
    );
  }
  const { status } = response;
  if (status >= 300 && status < 400)
    throw new ConnectorFailure(
      `Respondió ${status} (redirección): Turnetix no sigue redirecciones. Pon la URL final.`,
      status,
    );
  if (status < 200 || status >= 300)
    throw new ConnectorFailure(
      status === 401 || status === 403
        ? `Respondió ${status}: revisa las credenciales.`
        : `Respondió ${status}.`,
      status,
    );
  try {
    return { status, json: JSON.parse(response.text) as unknown };
  } catch {
    throw new ConnectorFailure(
      'La respuesta no es JSON (por ahora solo se lee JSON).',
      status,
    );
  }
}
