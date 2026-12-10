/**
 * Los tiempos del canal (SPEC-18; monolito: `canal.ts`, `conexion.ts`,
 * `cambio-de-dia.ts`). Funciones puras.
 */
import {
  addDays,
  instantOf,
  todayIn,
} from '../../appointments/helpers/local-time';

/** Cada cuánto late el canal. */
export const HEARTBEAT_MS = 20_000;
/** Cuánto espera el navegador antes de reconectar tras un cierre. */
export const CLIENT_RETRY_MS = 1000;
/** Cada cuánto el canal del médico revalida su sesión. */
export const REVALIDATE_SESSION_MS = 60_000;
export const RECYCLE_MIN_MS = 4 * 60_000;
export const RECYCLE_MAX_MS = 6 * 60_000;
/** Un segundo después de la medianoche: antes, las pantallas pedirían ayer. */
const MIDNIGHT_MARGIN_MS = 1000;

/** Entre 4 y 6 minutos al azar: que no reconecten todas a la vez. */
export function recycleMs(random = Math.random()): number {
  return (
    RECYCLE_MIN_MS + Math.floor(random * (RECYCLE_MAX_MS - RECYCLE_MIN_MS))
  );
}

/** Cuánto falta para la próxima medianoche del negocio, con su margen. */
export function msToNextMidnight(timeZone: string, now = Date.now()): number {
  const tomorrow = addDays(todayIn(timeZone, new Date(now)), 1);
  const midnight = instantOf(tomorrow, '00:00', timeZone).getTime();
  return midnight - now + MIDNIGHT_MARGIN_MS;
}
