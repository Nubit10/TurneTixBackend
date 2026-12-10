/**
 * CÓMO RECONOCER A UN EQUIPO sin la IP (SPEC-17; monolito:
 * `rastro-de-equipo.ts`, `agente-de-usuario.ts`, `ubicacion-ip.ts`). Todo el
 * negocio sale a internet por una sola IP: la IP dice "el negocio", no qué
 * computador fue. El rastro junta lo que sí lo distingue: el equipo legible
 * del User-Agent, el código corto del navegador y de qué red vino.
 *
 * Sin base de ubicación de IP ni redes registradas (D2). Nunca el
 * `X-Device-Id` ni el PIN. Funciones puras.
 */
import { isIP } from 'node:net';

/** La puerta con PIN: la del médico (SPEC-14) o la del televisor (SPEC-20). */
export type Gate = 'doctor' | 'screen';
export type Network = 'local' | 'probable' | 'outside' | 'unknown';

export interface Trace {
  device: string;
  code: string;
  network: Network;
  location: string;
}

export const UNKNOWN_DEVICE = 'Equipo desconocido';
export const LOCATION_UNAVAILABLE = 'Ubicación no disponible';
export const LOCAL_NETWORK = 'Red local';
export const PROBABLY_BUSINESS = 'Probablemente del negocio';
export const OUTSIDE_BUSINESS = 'Fuera del negocio';

const MAX_AGENT = 512;
export const CODE_LENGTH = 6;

type Rule = readonly [RegExp, (match: RegExpMatchArray) => string];

const SYSTEMS: readonly Rule[] = [
  [/Windows NT 10\.0/, () => 'Windows 10'],
  [/Windows NT 6\.3/, () => 'Windows 8.1'],
  [/Windows NT 6\.2/, () => 'Windows 8'],
  [/Windows NT 6\.1/, () => 'Windows 7'],
  [/Windows/, () => 'Windows'],
  [/Android (\d+)/, (m) => `Android ${m[1]}`],
  [/(?:iPhone|iPad|iPod).*? OS (\d+)_(\d+)/, (m) => `iOS ${m[1]}.${m[2]}`],
  [/Mac OS X (\d+)[_.](\d+)/, (m) => `macOS ${m[1]}.${m[2]}`],
  [/CrOS/, () => 'ChromeOS'],
  [/Linux/, () => 'Linux'],
];

const BROWSERS: readonly Rule[] = [
  [/Edg(?:e|A|iOS)?\/(\d+)/, (m) => `Edge ${m[1]}`],
  [/OPR\/(\d+)/, (m) => `Opera ${m[1]}`],
  [/Firefox\/(\d+)/, (m) => `Firefox ${m[1]}`],
  // La app del televisor es un WebView de Android: el `wv` lo delata.
  [/; wv\).*Chrome\/(\d+)/, (m) => `WebView ${m[1]}`],
  [/Chrome\/(\d+)/, (m) => `Chrome ${m[1]}`],
  [/Version\/(\d+(?:\.\d+)?).*Safari/, (m) => `Safari ${m[1]}`],
];

function firstMatch(rules: readonly Rule[], agent: string): string | null {
  for (const [pattern, name] of rules) {
    const match = agent.match(pattern);
    if (match) return name(match);
  }
  return null;
}

/** "Windows 10 · Chrome 130", o "Equipo desconocido". Se puede falsear: reconoce, no prueba. */
export function deviceName(agent: string | null | undefined): string {
  const text = (agent ?? '').slice(0, MAX_AGENT);
  const parts = [firstMatch(SYSTEMS, text), firstMatch(BROWSERS, text)];
  const known = parts.filter((p): p is string => p !== null);
  return known.length > 0 ? known.join(' · ') : UNKNOWN_DEVICE;
}

/** Lo que se pasa a la huella del servidor para el código del navegador. */
export const browserCodeInput = (gate: Gate, device: string) =>
  `codigo-de-navegador:${gate}:${device}`;

/** Los 6 primeros caracteres de la huella, en mayúscula. */
export const browserCode = (fingerprint: string) =>
  fingerprint.slice(0, CODE_LENGTH).toUpperCase();

/** [primer octeto, segundo mínimo, segundo máximo] */
const PRIVATE_V4: readonly (readonly [number, number, number])[] = [
  [10, 0, 255],
  [127, 0, 255],
  [172, 16, 31],
  [192, 168, 168],
  [169, 254, 254],
  [100, 64, 127],
];

function isPrivateV4(ip: string): boolean {
  const [first, second] = ip.split('.').map(Number);
  return PRIVATE_V4.some(
    ([octet, from, to]) => first === octet && second >= from && second <= to,
  );
}

function isPrivateV6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1') return true;
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateV4(mapped[1]);
  return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
}

/** Si la IP es de una red interna (la del propio negocio, o el mismo servidor). */
export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateV4(ip);
  return version === 6 && isPrivateV6(ip);
}

/** De qué red vino el intento (D2: sin ubicación por base de IP). */
export function networkOf(
  ip: string | null,
  trusted: (ip: string) => boolean,
): Pick<Trace, 'network' | 'location'> {
  if (!ip || isIP(ip) === 0)
    return { network: 'unknown', location: LOCATION_UNAVAILABLE };
  if (isPrivateIp(ip)) return { network: 'local', location: LOCAL_NETWORK };
  if (trusted(ip)) return { network: 'probable', location: PROBABLY_BUSINESS };
  return { network: 'outside', location: OUTSIDE_BUSINESS };
}
