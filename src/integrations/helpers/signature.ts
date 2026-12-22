import { createHmac, timingSafeEqual } from 'node:crypto';

/** Tolerancia del reloj para webhooks firmados: 5 minutos. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export const signPayload = (secret: string, timestamp: number, body: string) =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/** `t=<segundos>,v1=<hex>` */
export const signatureHeader = (
  secret: string,
  body: string,
  now = Date.now(),
) => {
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${signPayload(secret, t, body)}`;
};

export function parseSignature(
  header: string | undefined,
): { t: number; v1: string[] } | null {
  if (!header) return null;
  let t = NaN;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2);
    if (k === 't') t = Number(v);
    if (k === 'v1' && v && /^[0-9a-f]{64}$/.test(v)) v1.push(v);
  }
  return Number.isInteger(t) && v1.length ? { t, v1 } : null;
}

/** Verifica la firma de un cuerpo crudo; acepta varios `v1` (rotación). */
export function verifySignature(
  secret: string,
  header: string | undefined,
  body: string,
  now = Date.now(),
): boolean {
  const parsed = parseSignature(header);
  if (!parsed) return false;
  if (Math.abs(Math.floor(now / 1000) - parsed.t) > SIGNATURE_TOLERANCE_SECONDS)
    return false;
  const expected = Buffer.from(signPayload(secret, parsed.t, body), 'hex');
  return parsed.v1.some((candidate) => {
    const given = Buffer.from(candidate, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
