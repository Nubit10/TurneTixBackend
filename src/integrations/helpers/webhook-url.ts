import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** ¿La IP es privada, de loopback, de enlace local o reservada? */
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (v === 6) {
    const low = ip.toLowerCase();
    if (low === '::' || low === '::1') return true;
    const mapped = low.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(low);
  }
  return true;
}

export const URL_NOT_ALLOWED =
  'La URL del webhook tiene que ser https:// y pública (no una dirección interna).';

/** Problema de forma de la URL (sin red), o null. */
export function webhookUrlShapeProblem(
  raw: string,
  allowHttp: boolean,
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'La URL del webhook no es válida.';
  }
  if (raw.length > 500) return 'La URL del webhook es demasiado larga.';
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:'))
    return URL_NOT_ALLOWED;
  if (url.username || url.password)
    return 'La URL del webhook no puede llevar usuario ni contraseña.';
  return null;
}

/**
 * Resuelve el nombre y rechaza las IP internas (contra el SSRF). En dev
 * (`allowPrivate`) se aceptan, para probar contra la misma máquina.
 */
export async function resolvesToPublic(
  raw: string,
  allowPrivate: boolean,
): Promise<boolean> {
  if (allowPrivate) return true;
  const host = new URL(raw).hostname.replace(/^\[|\]$/g, '');
  try {
    const addresses = isIP(host)
      ? [{ address: host }]
      : await lookup(host, { all: true });
    return (
      addresses.length > 0 && addresses.every((a) => !isPrivateIp(a.address))
    );
  } catch {
    return false;
  }
}
