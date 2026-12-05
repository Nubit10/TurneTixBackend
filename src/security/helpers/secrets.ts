import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'node:crypto';

/**
 * Cifrado simétrico para secretos que el servidor necesita PODER LEER (el
 * enlace de consultorio) y huella con clave para buscar sin guardar en claro
 * (el PIN). Portado de `lib/seguridad/cifrado.ts` del monolito.
 *
 * AES-256-GCM: cifra y autentica; si alguien toca el texto en la base, el
 * descifrado falla en vez de devolver basura. Funciones puras: la clave la
 * pone `SecretsService`.
 */
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** 32 bytes a partir de cualquier secreto escrito a mano. */
export const deriveKey = (secret: string): Buffer =>
  createHash('sha256').update(secret).digest();

/** El resultado lleva IV + etiqueta + cuerpo. El IV es nuevo cada vez: reutilizarlo rompe GCM. */
export function encryptWith(key: Buffer, text: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

/** `null` si fue manipulado, no es un cifrado o la clave cambió. */
export function decryptWith(key: Buffer, stored: string): string | null {
  try {
    const raw = Buffer.from(stored, 'base64');
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const body = raw.subarray(IV_BYTES + TAG_BYTES);
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString(
      'utf8',
    );
  } catch {
    return null;
  }
}

/**
 * HMAC-SHA256 con la clave del servidor. Un hash a secas no serviría para un
 * PIN: hay solo un millón posibles y se probarían todos en un segundo.
 */
export const fingerprintWith = (key: Buffer, text: string): string =>
  createHmac('sha256', key).update(text).digest('hex');
