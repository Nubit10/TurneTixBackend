/**
 * EL AFORO DEL CANAL EN VIVO (SPEC-18; monolito: `lib/realtime/aforo.ts`):
 * cuántas conexiones hay abiertas AHORA, en total y por IP. No es el
 * limitador de intentos: este sube al abrir y baja al cerrar.
 *
 * Por IP solo cuenta con un proxy declarado (`TRUST_PROXY=1`): sin él la IP
 * la elige el cliente y limitar por ella no frena nada. Alto a propósito:
 * todo el negocio sale por UNA IP.
 */
export const DEFAULT_MAX_CONNECTIONS = 4000;
export const DEFAULT_MAX_PER_ORIGIN = 400;
/** Entre dos apuntes de rechazo: el aviso no puede ser el próximo problema. */
export const MS_BETWEEN_REJECTION_LOGS = 10_000;

export interface Seat {
  /** Idempotente: la misma conexión se suelta por más de un camino. */
  release: () => void;
}

export type RejectReason = 'aforo_global' | 'aforo_por_origen';

export type Admission =
  { admitted: true; seat: Seat } | { admitted: false; reason: RejectReason };

/** Un tope del entorno; un valor inválido no apaga la protección. */
export function limitFrom(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export class Capacity {
  private total = 0;
  private readonly perOrigin = new Map<string, number>();
  private lastLog = 0;

  constructor(
    private readonly maxTotal: number,
    private readonly maxPerOrigin: number,
  ) {}

  /** `origin` null: sin proxy de fiar, solo cuenta el total. */
  take(origin: string | null): Admission {
    if (this.total >= this.maxTotal)
      return { admitted: false, reason: 'aforo_global' };
    if (origin && (this.perOrigin.get(origin) ?? 0) >= this.maxPerOrigin)
      return { admitted: false, reason: 'aforo_por_origen' };
    this.total += 1;
    if (origin)
      this.perOrigin.set(origin, (this.perOrigin.get(origin) ?? 0) + 1);
    let released = false;
    return {
      admitted: true,
      seat: {
        release: () => {
          if (released) return;
          released = true;
          this.total -= 1;
          if (!origin) return;
          const left = (this.perOrigin.get(origin) ?? 1) - 1;
          if (left > 0) this.perOrigin.set(origin, left);
          else this.perOrigin.delete(origin);
        },
      },
    };
  }

  get open(): number {
    return this.total;
  }

  /** Si este rechazo se apunta: uno cada 10 s como mucho. */
  shouldLogRejection(now = Date.now()): boolean {
    if (now - this.lastLog < MS_BETWEEN_REJECTION_LOGS) return false;
    this.lastLog = now;
    return true;
  }
}
