import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { gunzip } from 'node:zlib';
import {
  InternalAddressError,
  isPrivateIp,
  publicLookup,
} from './private-network';

export class OutgoingTimeout extends Error {
  constructor() {
    super('No respondió a tiempo.');
  }
}

export class OutgoingTooBig extends Error {
  constructor() {
    super('La respuesta es demasiado grande.');
  }
}

export interface OutgoingRequest {
  method: 'GET' | 'POST';
  url: URL;
  headers: Record<string, string>;
  body?: string | null;
  /** Desde que empieza hasta que termina de leerse la respuesta. */
  timeoutMs: number;
  /** Lo más que se lee del cuerpo; 0 = no se lee. */
  maxBytes: number;
  /** Solo en desarrollo: deja llamar a la misma máquina. */
  allowPrivate: boolean;
}

export interface OutgoingResponse {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
}

/**
 * Una petición a una dirección que escribió un cliente: webhook o conector
 * (SPEC-57). No es `fetch` porque ahí no se puede revisar la dirección al
 * conectar. No sigue redirecciones.
 */
export function outgoingRequest(
  call: OutgoingRequest,
): Promise<OutgoingResponse> {
  const { url, allowPrivate, maxBytes } = call;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  // Con una IP escrita no hay nombre que resolver: `lookup` no se usa.
  if (!allowPrivate && isIP(host) !== 0 && isPrivateIp(host))
    return Promise.reject(new InternalAddressError());

  return new Promise((resolve, reject) => {
    const body = call.body ? Buffer.from(call.body) : null;
    const send = url.protocol === 'http:' ? httpRequest : httpsRequest;
    const request = send(url, {
      method: call.method,
      headers: {
        'Accept-Encoding': maxBytes > 0 ? 'gzip, identity' : 'identity',
        ...call.headers,
        ...(body ? { 'Content-Length': String(body.byteLength) } : {}),
      },
      ...(allowPrivate ? {} : { lookup: publicLookup }),
    });
    // Lo primero que pase decide; lo que venga después de cortar ya no cuenta.
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error);
      request.destroy();
    };
    const timer = setTimeout(() => fail(new OutgoingTimeout()), call.timeoutMs);
    request.on('error', fail);
    request.on('response', (response) => {
      const done = (text: string) => {
        clearTimeout(timer);
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          text,
        });
      };
      response.on('error', fail);
      if (maxBytes === 0) {
        done('');
        request.destroy();
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      response.on('data', (chunk: Buffer) => {
        total += chunk.byteLength;
        if (total > maxBytes) fail(new OutgoingTooBig());
        else chunks.push(chunk);
      });
      response.on('end', () => {
        const raw = Buffer.concat(chunks);
        if (response.headers['content-encoding'] !== 'gzip')
          return done(raw.toString('utf8'));
        // Un gzip pequeño puede abrirse en gigas: también lleva tope.
        gunzip(raw, { maxOutputLength: maxBytes }, (error, text) => {
          if (!error) return done(text.toString('utf8'));
          const { code } = error as NodeJS.ErrnoException;
          fail(code === 'ERR_BUFFER_TOO_LARGE' ? new OutgoingTooBig() : error);
        });
      });
    });
    request.end(body ?? undefined);
  });
}
