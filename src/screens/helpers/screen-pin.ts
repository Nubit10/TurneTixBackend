/**
 * EL PIN Y EL TOKEN DE LOS TELEVISORES (SPEC-20; monolito:
 * `lib/pantallas/reglas.ts`, `forma.ts`, `version-app.ts`). Puro.
 *
 * Un PIN fijo de 3 dígitos por negocio: se escribe con el control remoto. Lo
 * sortea el sistema, nunca uno fácil. Después del PIN, un token de verdad:
 * `<id>.<secreto>` con 32 bytes al azar; en la base solo su SHA-256.
 */
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';

export const SCREEN_PIN_DIGITS = 3;

export function isValidScreenPin(pin: unknown): pin is string {
  return (
    typeof pin === 'string' &&
    new RegExp(`^\\d{${SCREEN_PIN_DIGITS}}$`).test(pin)
  );
}

/** Tres iguales o escaleras (012, 123… y al revés): los que se prueban primero. */
export function isEasyScreenPin(pin: string): boolean {
  const [a, b, c] = [...pin].map(Number);
  return (
    (a === b && b === c) ||
    (b - a === 1 && c - b === 1) ||
    (a - b === 1 && b - c === 1)
  );
}

export function drawScreenPin(
  random: (max: number) => number = (max) => randomInt(0, max),
): string {
  for (;;) {
    const pin = String(random(10 ** SCREEN_PIN_DIGITS)).padStart(
      SCREEN_PIN_DIGITS,
      '0',
    );
    if (!isEasyScreenPin(pin)) return pin;
  }
}

/** Lo que se le da a la huella con clave: el PIN, atado al negocio. */
export const screenPinInput = (businessId: string, pin: string) =>
  `pantalla:${businessId}:${pin}`;

export const hashSecret = (secret: string) =>
  createHash('sha256').update(secret).digest('hex');

export function createScreenToken(): {
  id: string;
  token: string;
  tokenHash: string;
} {
  const id = randomUUID();
  const secret = randomBytes(32).toString('base64url');
  return { id, token: `${id}.${secret}`, tokenHash: hashSecret(secret) };
}

const TOKEN_SHAPE = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;

/** Cualquier otra forma es que no hay token. */
export function readScreenToken(
  value: string | null | undefined,
): { id: string; secret: string } | null {
  if (!value || value.length > 100) return null;
  const parts = TOKEN_SHAPE.exec(value);
  return parts ? { id: parts[1], secret: parts[2] } : null;
}

/** La versión de la app que abrió la conexión: `TurnosTV/<versión>`. */
export function appVersionOf(agent: string | null | undefined): string | null {
  const found = agent ? /TurnosTV\/([0-9A-Za-z.+-]{1,20})/.exec(agent) : null;
  return found ? found[1] : null;
}

/** La última app publicada (D3): de las variables de entorno, solo `https`. */
export function publishedAppVersion(env: {
  code?: string;
  version?: string;
  url?: string;
}) {
  const code = Number.parseInt(env.code ?? '', 10);
  const url = env.url?.trim() || null;
  return {
    versionCode: Number.isInteger(code) && code > 0 ? code : 0,
    version: env.version?.trim() || null,
    url: url && url.startsWith('https://') ? url : null,
  };
}

/** "Televisor N" para el que nace: los vinculados alguna vez + 1. */
export const newScreenName = (linkedEver: number) =>
  `Televisor ${linkedEver + 1}`;

/** Como mucho una anotación por minuto, o ya si cambió la versión de la app. */
export const CONNECTION_NOTE_MS = 60_000;
export function shouldNoteConnection(
  last: { at: Date | null; appVersion: string | null },
  now: Date,
  appVersion: string | null,
): boolean {
  if (!last.at) return true;
  if (appVersion && appVersion !== last.appVersion) return true;
  return now.getTime() - last.at.getTime() >= CONNECTION_NOTE_MS;
}
