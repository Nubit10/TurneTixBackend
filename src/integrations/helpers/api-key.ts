import { createHash, randomBytes } from 'node:crypto';

/** `dtk_live_<12>_<32>`: prefijo visible + secreto. Base 62 sin símbolos. */
const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const KEY_FORMAT = /^dtk_live_([A-Za-z0-9]{12})_([A-Za-z0-9]{32})$/;

export function randomToken(length: number): string {
  const bytes = randomBytes(length * 2);
  let out = '';
  for (let i = 0; out.length < length && i < bytes.length; i++) {
    // Rechazo para no sesgar: 248 = 62 * 4.
    if (bytes[i] < 248) out += ALPHABET[bytes[i] % 62];
  }
  return out.length === length ? out : randomToken(length);
}

export const hashKey = (key: string) =>
  createHash('sha256').update(key).digest('hex');

export function newApiKey(): { key: string; prefix: string; hash: string } {
  const prefix = `dtk_live_${randomToken(12)}`;
  const key = `${prefix}_${randomToken(32)}`;
  return { key, prefix, hash: hashKey(key) };
}

export const isWellFormedKey = (value: string) => KEY_FORMAT.test(value);

/** `whsec_<40>`: secretos de firma. */
export const newSecret = () => `whsec_${randomToken(40)}`;
