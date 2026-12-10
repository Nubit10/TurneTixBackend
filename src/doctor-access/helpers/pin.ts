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
