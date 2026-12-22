/**
 * La forma del PIN de los médicos (SPEC-14; monolito: `forma-pin.ts`,
 * `reglas-pin.ts`). Seis dígitos al azar, uno por médico dentro del negocio,
 * nunca uno fácil: son los primeros que prueba quien quiere entrar.
 */
import { randomInt } from 'node:crypto';

export const PIN_DIGITS = 6;
/** Cuántas veces se vuelve a sortear si sale el PIN de otro médico. */
export const MAX_DRAWS = 20;

export const PIN_OF_OTHER_DOCTOR =
  'Ese PIN ya lo tiene otro médico. Escribe otro.';

const PIN_SHAPE = new RegExp(`^\\d{${PIN_DIGITS}}$`);

export function isValidPin(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_SHAPE.test(pin);
}

/** Todos iguales (111111) o en escalera (123456, 654321). */
export function isEasyPin(pin: string): boolean {
  const digits = [...pin].map(Number);
  const same = digits.every((d) => d === digits[0]);
  const steps = digits.slice(1).map((d, i) => d - digits[i]);
  const ladder = steps.every((s) => s === 1) || steps.every((s) => s === -1);
  return same || ladder;
}

/** Un PIN al azar con el generador criptográfico, nunca de los fáciles. */
export function drawPin(
  random: (max: number) => number = randomIntBelow,
): string {
  for (;;) {
    const pin = String(random(10 ** PIN_DIGITS)).padStart(PIN_DIGITS, '0');
    if (!isEasyPin(pin)) return pin;
  }
}

function randomIntBelow(max: number): number {
  return randomInt(0, max);
}

/** Por qué no se acepta un PIN escrito a mano, o null si vale. */
export function whyNotChoosePin(pin: string): string | null {
  if (!isValidPin(pin))
    return `El PIN debe tener ${PIN_DIGITS} dígitos, solo números.`;
  if (isEasyPin(pin))
    return 'Ese PIN es demasiado fácil de adivinar (todos iguales o en escalera). Escribe otro.';
  return null;
}

// --- SPEC-37: el PIN de 3 iniciales y 6 dígitos, único en toda la plataforma ---

export const PIN_LETTERS = 3;
export type PinFormat = 'v1' | 'v2';

const V2_SHAPE = new RegExp(`^[A-Z]{${PIN_LETTERS}}\\d{${PIN_DIGITS}}$`);

/** Mayúsculas, sin tildes, sin guion ni espacios: `jpg 482-193` → `JPG482193`. */
export function normalizePin(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 40);
}

/** `JPG482193` (ya normalizado). */
export function isV2Pin(pin: string): boolean {
  return V2_SHAPE.test(pin);
}

/** Como se muestra: `JPG-482193`. Un PIN viejo queda igual. */
export function formatPin(pin: string): string {
  return isV2Pin(pin)
    ? `${pin.slice(0, PIN_LETTERS)}-${pin.slice(PIN_LETTERS)}`
    : pin;
}

const TITLES = new Set(['DR', 'DRA', 'DOCTOR', 'DOCTORA']);
const PARTICLES = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y', 'SAN']);

/**
 * Las 3 letras del PIN (D1): 1.ª palabra + las 2 últimas; con 2 palabras,
 * 1.ª + 2.ª + 2.ª letra de la 2.ª; con 1, sus 3 primeras (relleno `X`).
 */
export function initialsOf(name: string): string {
  const words = (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !TITLES.has(w) && !PARTICLES.has(w));
  let letters: string;
  if (words.length >= 3)
    letters = words[0][0] + words.at(-2)![0] + words.at(-1)![0];
  else if (words.length === 2)
    letters = words[0][0] + words[1][0] + (words[1][1] ?? 'X');
  else letters = (words[0] ?? '').slice(0, PIN_LETTERS);
  return letters.padEnd(PIN_LETTERS, 'X');
}

/** Un PIN nuevo `AAA999999` (normalizado), nunca con dígitos fáciles. */
export function drawV2Pin(
  name: string,
  random?: (max: number) => number,
): string {
  return initialsOf(name) + drawPin(random);
}

/** Lo que se le da a la huella: sin negocio, para que sea única en la plataforma. */
export const v2PinInput = (pin: string) => `pin-medico-v2:${pin}`;

/** Hasta cuándo valen los PIN viejos y `POST /screens/link` (D2). */
export const DEFAULT_LEGACY_UNTIL = '2026-12-28T23:59:59-05:00';

export function legacyAllowed(until: string | undefined, now: number): boolean {
  const limit = Date.parse(until?.trim() || DEFAULT_LEGACY_UNTIL);
  return Number.isNaN(limit) ? false : now <= limit;
}
