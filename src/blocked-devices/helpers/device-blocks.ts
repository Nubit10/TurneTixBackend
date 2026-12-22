/**
 * LOS EQUIPOS BLOQUEADOS POR PIN EQUIVOCADO (SPEC-17; monolito:
 * `bloqueos-de-equipo.ts`, `pistas-de-pin.ts`, `red-del-hospital.ts`).
 *
 * Cada bloqueo lleva un id al azar (no adivinable) que es lo ÚNICO que ve el
 * panel: el `X-Device-Id` nunca sale del servidor, y el PIN no se guarda.
 * Vive en memoria, acotado (D1): un reinicio libera todos los equipos; el log
 * conserva cada bloqueo. El tiempo se inyecta: se prueba solo.
 */
import { randomBytes } from 'node:crypto';
import { putRecent, trimOldest } from './bounded';
import type { Gate, Trace } from './device-trace';

export const MAX_BLOCKS = 500;
export const MAX_NAMES = 2_000;
export const MAX_HINTS = 2_000;
export const MAX_TRUSTED_IPS_PER_BUSINESS = 200;
export const TRUSTED_IP_MS = 7 * 24 * 60 * 60 * 1000;
export const BLOCK_ID_SHAPE = /^[A-Za-z0-9_-]{22}$/;

/** Lo que ve el administrador de un bloqueo. */
export interface DeviceBlock {
  id: string;
  businessId: string;
  gate: Gate;
  ip: string | null;
  /** Ms desde epoch. */
  from: number;
  until: number;
  /** Último médico que entró en ese equipo, si se sabe. */
  identification: string | null;
  /** Pista: el médico al que más se parecían los PIN. Nunca el PIN. */
  looksLike: string | null;
  trace: Trace;
}

interface BlockRecord extends DeviceBlock {
  deviceKey: string;
  unlocked: boolean;
}

export interface NewBlock {
  businessId: string;
  gate: Gate;
  deviceKey: string;
  ip: string | null;
  from: number;
  until: number;
  identification: string | null;
  looksLike: string | null;
  trace: Trace;
}

export interface Unlock {
  block: DeviceBlock;
  deviceKey: string;
  /** Otro lo levantó antes: no se vuelve a apuntar. */
  already: boolean;
}

const publicOf = ({ deviceKey, unlocked, ...block }: BlockRecord) => {
  void deviceKey;
  void unlocked;
  return block;
};

export class DeviceBlocks {
  private readonly blocks = new Map<string, BlockRecord>();

  /** Bloquea; null si ese equipo ya lo estaba (el aviso sale una sola vez). */
  block(input: NewBlock, now: number): DeviceBlock | null {
    this.purge(now);
    if (this.current(input.gate, input.deviceKey, now)) return null;
    const record: BlockRecord = {
      ...input,
      id: randomBytes(16).toString('base64url'),
      unlocked: false,
    };
    this.blocks.set(record.id, record);
    trimOldest(this.blocks, MAX_BLOCKS);
    return publicOf(record);
  }

  /** Los vigentes de ese negocio, del más nuevo al más viejo. */
  active(businessId: string, now: number): DeviceBlock[] {
    this.purge(now);
    return [...this.blocks.values()]
      .filter((b) => !b.unlocked && b.businessId === businessId)
      .map(publicOf)
      .reverse();
  }

  /**
   * Lo marca levantado; se conserva hasta vencer para que repetir responda
   * igual. null si no existe, venció o es de otro negocio.
   */
  unlock(id: string, businessId: string, now: number): Unlock | null {
    this.purge(now);
    const record = this.blocks.get(id);
    if (!record || record.businessId !== businessId) return null;
    const already = record.unlocked;
    record.unlocked = true;
    return { block: publicOf(record), deviceKey: record.deviceKey, already };
  }

  private current(gate: Gate, deviceKey: string, now: number) {
    for (const b of this.blocks.values())
      if (
        b.gate === gate &&
        b.deviceKey === deviceKey &&
        !b.unlocked &&
        b.until > now
      )
        return b;
    return undefined;
  }

  private purge(now: number) {
    for (const [id, b] of this.blocks)
      if (b.until <= now) this.blocks.delete(id);
  }
}

/** Quién entró por última vez en cada equipo (`gate:deviceKey`). */
export class DeviceNames {
  private readonly names = new Map<string, string>();

  remember(key: string, name: string) {
    putRecent(this.names, key, name, MAX_NAMES);
  }

  of(key: string): string | null {
    return this.names.get(key) ?? null;
  }
}

/**
 * Los "parecidos" de un equipo mientras falla: cuántos intentos se parecían
 * al PIN de cada médico. Solo el nombre y una cuenta.
 */
export class PinHints {
  private readonly hints = new Map<string, Map<string, number>>();

  note(key: string, name: string) {
    const count = this.hints.get(key) ?? new Map<string, number>();
    count.set(name, (count.get(name) ?? 0) + 1);
    putRecent(this.hints, key, count, MAX_HINTS);
  }

  /** El de más intentos parecidos; con empate, ninguno. */
  best(key: string): string | null {
    const sorted = [...(this.hints.get(key) ?? new Map<string, number>())].sort(
      (a, b) => b[1] - a[1],
    );
    const [first, second] = sorted;
    if (!first || (second && second[1] === first[1])) return null;
    return first[0];
  }

  forget(key: string) {
    this.hints.delete(key);
  }
}

/**
 * Las IP desde las que hubo un acceso bueno de ese negocio (login del
 * personal o PIN correcto) en los últimos 7 días. Solo una sospecha: no da
 * ningún permiso.
 */
export class TrustedIps {
  private readonly byBusiness = new Map<string, Map<string, number>>();

  note(businessId: string, ip: string | null, now: number) {
    if (!ip) return;
    const ips = this.byBusiness.get(businessId) ?? new Map<string, number>();
    putRecent(ips, ip, now, MAX_TRUSTED_IPS_PER_BUSINESS);
    this.byBusiness.set(businessId, ips);
  }

  has(businessId: string, ip: string, now: number): boolean {
    const last = this.byBusiness.get(businessId)?.get(ip);
    return last !== undefined && now - last <= TRUSTED_IP_MS;
  }

  /**
   * SPEC-37: el ÚNICO negocio que confía en esa IP, o null. Con el PIN nuevo
   * el fallo no dice de qué negocio es; si sale de la red de uno solo, se le
   * muestra a él en "Equipos bloqueados".
   */
  onlyBusinessOf(ip: string | null, now: number): string | null {
    if (!ip) return null;
    const found = [...this.byBusiness.keys()].filter((id) =>
      this.has(id, ip, now),
    );
    return found.length === 1 ? found[0] : null;
  }
}
