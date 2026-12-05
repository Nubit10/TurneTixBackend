import { HttpException, HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { RateLimiter } from './rate-limiter';

/**
 * Freno general de la API (monolito: `lib/seguridad/freno-general.ts`). Es la
 * red de abajo: los frenos finos (login, PIN, consultas pesadas) van aparte.
 *
 * Cifras pensadas para un hospital entero detrás de UNA IP (30–40 pantallas):
 *   - Peticiones por IP: 3000/min.
 *   - Mutaciones por IP: 600/min.
 *   - Mutaciones por persona: 120/min (2/s sostenido), por usuario, no por IP,
 *     para que el bucle de uno no frene a todos.
 * Los canales en vivo (`/stream`) no cuentan: son conexiones largas.
 */
const ONE_MINUTE = 60_000;

export const GENERAL_LIMITS = {
  requestsPerIp: 3000,
  mutationsPerIp: 600,
  mutationsPerPerson: 120,
  windowMs: ONE_MINUTE,
} as const;

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const isMutation = (method: string) =>
  MUTATING_METHODS.has(method.toUpperCase());

export const isLiveChannel = (path: string) =>
  path.split('?')[0].endsWith('/stream');

export class TooManyRequests extends HttpException {
  constructor(message: string) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}

export const tooManyActions = (seconds: number) =>
  new TooManyRequests(
    `Se hicieron demasiadas acciones seguidas. Espera ${seconds} segundos y vuelve a intentarlo.`,
  );

/** Segundos de espera si se pasó; null si puede seguir. */
function waitIfExceeded(
  limiter: RateLimiter,
  action: string,
  key: string,
  limit: number,
): number | null {
  const result = limiter.hit(action, key, limit, GENERAL_LIMITS.windowMs);
  return result.allowed ? null : result.retryAfterSeconds;
}

/** Cupo por IP. Las mutaciones cuentan en los dos: también son peticiones. */
export function waitForIp(
  limiter: RateLimiter,
  ip: string,
  mutation: boolean,
): number | null {
  const wait = waitIfExceeded(
    limiter,
    'api_ip',
    ip,
    GENERAL_LIMITS.requestsPerIp,
  );
  if (wait !== null || !mutation) return wait;
  return waitIfExceeded(
    limiter,
    'api_mutation_ip',
    ip,
    GENERAL_LIMITS.mutationsPerIp,
  );
}

/** Cupo de mutaciones de una persona (`user` o `professional`, módulo 7). */
export function waitForPerson(
  limiter: RateLimiter,
  kind: 'user' | 'professional',
  id: string,
): number | null {
  return waitIfExceeded(
    limiter,
    `api_mutation_${kind}`,
    id,
    GENERAL_LIMITS.mutationsPerPerson,
  );
}

/** Pone `Retry-After` y devuelve la excepción 429 lista para lanzar. */
export function rejectWithRetryAfter(
  response: Response,
  seconds: number,
): TooManyRequests {
  response.setHeader('Retry-After', String(seconds));
  return tooManyActions(seconds);
}
