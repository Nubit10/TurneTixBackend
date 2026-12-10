/**
 * SI UN PIN EQUIVOCADO SE PARECE AL DE UN MÉDICO (SPEC-17; monolito:
 * `pin-parecido.ts`), para que el administrador sepa a quién llamar.
 *
 * "Parecido" son los dos errores de dedo más comunes: UNA cifra distinta, o
 * DOS VECINAS cambiadas de sitio. Es una pista, no una prueba: solo se nombra
 * si el parecido es con UN solo médico, y nunca sale el PIN. Funciones puras.
 */
import { isValidPin } from '../../doctor-access/helpers/pin';

export interface PinToCompare {
  name: string;
  pin: string;
}

export function isSimilarPin(attempt: string, real: string): boolean {
  if (attempt.length !== real.length) return false;
  const different = [...attempt].flatMap((digit, i) =>
    digit === real[i] ? [] : [i],
  );
  if (different.length === 1) return true;
  if (different.length !== 2) return false;
  const [first, second] = different;
  return (
    second === first + 1 &&
    attempt[first] === real[second] &&
    attempt[second] === real[first]
  );
}

/** El nombre del ÚNICO médico con un PIN parecido; con ninguno o varios, null. */
export function onlySimilarTo(
  attempt: string,
  candidates: readonly PinToCompare[],
): string | null {
  if (!isValidPin(attempt)) return null;
  const similar = candidates.filter((c) => isSimilarPin(attempt, c.pin));
  return similar.length === 1 ? similar[0].name : null;
}
