/**
 * EL CÓDIGO QUE MUESTRA EL TELEVISOR SIN VINCULAR (SPEC-37). Puro.
 *
 * Seis dígitos al azar, de un solo uso, que vencen a los 10 minutos. En la
 * base solo su huella con clave (nunca el número) y el SHA-256 del secreto
 * con que el televisor pregunta si ya lo vincularon.
 */
import { randomBytes, randomInt } from 'node:crypto';

export const PAIRING_CODE_DIGITS = 6;
export const PAIRING_TTL_MS = 10 * 60 * 1000;
/** Cuántas veces se vuelve a sortear si sale un código vigente. */
export const PAIRING_DRAWS = 20;

export const PAIRING_CODE_INVALID =
  'Ese código no existe o ya venció. Escribe el que muestra el televisor ahora.';

export function drawPairingCode(
  random: (max: number) => number = (max) => randomInt(0, max),
): string {
  return String(random(10 ** PAIRING_CODE_DIGITS)).padStart(
    PAIRING_CODE_DIGITS,
    '0',
  );
}

/** Solo los dígitos: `482 193` o `482-193` → `482193`. */
export function normalizePairingCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\D/g, '').slice(0, 20) : '';
}

export function isPairingCode(code: string): boolean {
  return new RegExp(`^\\d{${PAIRING_CODE_DIGITS}}$`).test(code);
}

/** Lo que se le da a la huella con clave: sin negocio (el TV no lo sabe). */
export const pairingCodeInput = (code: string) => `tv-vinculo:${code}`;

export const newPairingSecret = () => randomBytes(32).toString('base64url');

/**
 * Un tope de N golpes por llave en una ventana (en memoria, por proceso).
 * Devuelve los ms que faltan si la llave ya llegó al tope, o null.
 */
export class SlidingLimit {
  private readonly hits = new Map<string, number[]>();
  private prunedAt = 0;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Si la llave está frenada, cuánto falta (ms); si no, null. */
  waitFor(key: string): number | null {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter(
      (t) => t > now - this.windowMs,
    );
    if (recent.length < this.max) return null;
    return Math.max(1, recent[0] + this.windowMs - now);
  }

  hit(key: string) {
    const now = this.now();
    const recent = (this.hits.get(key) ?? []).filter(
      (t) => t > now - this.windowMs,
    );
    recent.push(now);
    this.hits.set(key, recent);
    // Como mucho una vez por minuto: recorrer 50 000 llaves en cada golpe sería
    // el mismo problema que se quiere evitar.
    if (this.hits.size > 50_000 && now - this.prunedAt > 60_000) {
      this.prunedAt = now;
      for (const [k, list] of this.hits)
        if (list.every((t) => t <= now - this.windowMs)) this.hits.delete(k);
    }
  }
}
