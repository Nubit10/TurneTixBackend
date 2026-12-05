import { createHash } from 'node:crypto';

/**
 * Limitador en memoria: cuántas veces pasó algo por clave dentro de una
 * ventana. Portado de `lib/seguridad/limitador.ts` del monolito.
 *
 * Dos formas de usarlo:
 *   - `hit`: cuenta cada uso y dice si se pasó (frenos de ritmo).
 *   - `isOverFailures` + `addFailure` + `clear`: mirar sin contar y contar solo
 *     lo que FALLA (login). Un uso normal no gasta cupo.
 *
 * Una sola instancia por proceso (proveedor de `SecurityModule`). Se pierde al
 * reiniciar, y está bien: es una ventana de minutos contra la fuerza bruta.
 */
interface Window {
  count: number;
  expiresAt: number;
}

export interface HitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Más de esto no es trabajo, es una avalancha. Al llenarse se tira un 10 %. */
export const MAX_WINDOWS_IN_MEMORY = 50_000;
const PURGE_EVERY_MS = 60_000;

export class RateLimiter {
  private readonly windows = new Map<string, Window>();
  private lastPurge = 0;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxWindows = MAX_WINDOWS_IN_MEMORY,
  ) {}

  get size(): number {
    return this.windows.size;
  }

  /** Cuenta un uso y dice si sigue dentro del límite. */
  hit(
    action: string,
    identifier: string,
    limit: number,
    windowMs: number,
  ): HitResult {
    const now = this.now();
    const window = this.add(keyOf(action, identifier), windowMs, now);
    return {
      allowed: window.count <= limit,
      retryAfterSeconds:
        window.count === 1
          ? 0
          : Math.max(1, Math.ceil((window.expiresAt - now) / 1000)),
    };
  }

  /** Mira, sin contar, si la clave ya llegó a `limit` fallos. */
  isOverFailures(action: string, identifier: string, limit: number): boolean {
    const live = this.live(keyOf(action, identifier), this.now());
    return Boolean(live && live.count >= limit);
  }

  addFailure(action: string, identifier: string, windowMs: number) {
    this.add(keyOf(action, identifier), windowMs, this.now());
  }

  /** Cuando la acción sale bien: el límite cuenta fallos, no usos. */
  clear(action: string, identifier: string) {
    this.windows.delete(keyOf(action, identifier));
  }

  private add(key: string, windowMs: number, now: number): Window {
    if (now - this.lastPurge > PURGE_EVERY_MS) this.purgeExpired(now);

    const live = this.live(key, now);
    if (live) {
      live.count += 1;
      return live;
    }
    if (this.windows.size >= this.maxWindows) this.makeRoom(now);
    const created = { count: 1, expiresAt: now + windowMs };
    this.windows.set(key, created);
    return created;
  }

  private live(key: string, now: number): Window | undefined {
    const window = this.windows.get(key);
    return window && window.expiresAt > now ? window : undefined;
  }

  private purgeExpired(now: number) {
    for (const [key, window] of this.windows) {
      if (window.expiresAt <= now) this.windows.delete(key);
    }
    this.lastPurge = now;
  }

  /**
   * Primero lo vencido y, si no basta, las ventanas MÁS ANTIGUAS. Las cuentas
   * de todo el servidor (`*_total`) nunca se desalojan: son las que frenan a
   * quien llena el mapa con claves nuevas.
   */
  private makeRoom(now: number) {
    this.purgeExpired(now);
    let toEvict =
      this.windows.size >= this.maxWindows
        ? Math.max(1, Math.floor(this.maxWindows / 10))
        : 0;
    for (const key of this.windows.keys()) {
      if (toEvict <= 0) return;
      if (isServerWide(key)) continue;
      this.windows.delete(key);
      toEvict -= 1;
    }
  }
}

/**
 * La clave guarda un HASH del identificador: lo escribe quien hace la
 * petición, y un texto de un mega por intento llenaría la memoria.
 */
function keyOf(action: string, identifier: string): string {
  const normalized = identifier.trim().toLowerCase() || 'desconocido';
  return `${action}:${createHash('sha256').update(normalized).digest('base64url')}`;
}

function isServerWide(key: string): boolean {
  return key.slice(0, key.indexOf(':')).endsWith('_total');
}
