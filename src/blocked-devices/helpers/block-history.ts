/**
 * EL HISTORIAL RECIENTE DE BLOQUEOS Y DE INTENTOS DE PIN (SPEC-17; monolito:
 * `historial-de-bloqueos.ts`, `intentos-de-pin.ts`).
 *
 * - Historial: cada bloqueo, quién lo levantó y cuándo, y quién entró después
 *   desde ese mismo navegador.
 * - Intentos: una fila POR EQUIPO (puerta + código del navegador) con al menos
 *   un fallo en 72 h, aunque no llegara a bloquearse.
 *
 * En memoria, acotado (D1). Nunca el PIN ni el `X-Device-Id`: solo el código
 * corto del navegador. Todo por negocio. El tiempo se inyecta.
 */
import { randomUUID } from 'node:crypto';
import { lastOf, putRecent } from './bounded';
import type { DeviceBlock } from './device-blocks';
import type { Gate, Trace } from './device-trace';

export const MAX_HISTORY = 2_000;
export const MAX_DEVICES_WITH_ATTEMPTS = 2_000;
export const ATTEMPTS_RETENTION_MS = 72 * 60 * 60 * 1000;
/** Pasado este rato, entrar desde el mismo navegador ya no explica el bloqueo. */
export const ENTERED_AFTER_MS = 12 * 60 * 60 * 1000;
const MAX_MOMENTS_PER_DEVICE = 500;
const MAX_IPS_PER_DEVICE = 20;

export interface Moment {
  /** Ms desde epoch. */
  at: number;
}
export interface UnlockNote extends Moment {
  by: string;
}
export interface EntryNote extends Moment {
  name: string;
}

export interface HistoryEntry extends DeviceBlock {
  unlock: UnlockNote | null;
  enteredAfter: EntryNote | null;
}

export interface HistoryRow extends HistoryEntry {
  timesBlocked: number;
}

export interface Window {
  businessId: string;
  /** Ms desde epoch. */
  from: number;
  limit: number;
}

/** Un acierto real desde un navegador. */
export interface Success {
  businessId: string;
  gate: Gate;
  code: string;
  name: string;
}

export interface Failure {
  businessId: string;
  gate: Gate;
  trace: Trace;
  ip: string | null;
  looksLike: string | null;
  identification: string | null;
}

interface DeviceAttempts extends Trace {
  /** Al azar: distingue la fila en el panel sin enseñar el código (SPEC-42). */
  key: string;
  businessId: string;
  gate: Gate;
  ip: string | null;
  ips: string[];
  fails: number[];
  blocks: number[];
  blockedUntil: number | null;
  looksLike: string | null;
  identification: string | null;
  enteredAfter: EntryNote | null;
  unlock: UnlockNote | null;
}

export interface AttemptRow extends Omit<Trace, 'code'> {
  key: string;
  gate: Gate;
  ip: string | null;
  ipCount: number;
  failedAttempts: number;
  firstAttempt: number;
  lastAttempt: number;
  timesBlocked: number;
  blockedNow: boolean;
  looksLike: string | null;
  identification: string | null;
  enteredAfter: EntryNote | null;
  unlock: UnlockNote | null;
}

const sameBrowser = (
  a: { businessId: string; gate: Gate; trace: Trace },
  b: { businessId: string; gate: Gate; trace: Trace },
) =>
  a.businessId === b.businessId &&
  a.gate === b.gate &&
  a.trace.code === b.trace.code;

const last = (moments: readonly number[]) => moments[moments.length - 1] ?? 0;

export class BlockHistory {
  private readonly entries = new Map<string, HistoryEntry>();

  add(block: DeviceBlock) {
    putRecent(
      this.entries,
      block.id,
      { ...block, unlock: null, enteredAfter: null },
      MAX_HISTORY,
    );
  }

  unlocked(id: string, unlock: UnlockNote) {
    const entry = this.entries.get(id);
    if (entry && !entry.unlock) entry.unlock = unlock;
  }

  /** "Después entró" en los bloqueos de ese navegador de las 12 h anteriores. */
  entered({ businessId, gate, code, name }: Success, now: number) {
    for (const entry of this.entries.values()) {
      const mine =
        entry.businessId === businessId &&
        entry.gate === gate &&
        entry.trace.code === code;
      const recent = entry.from <= now && now - entry.from <= ENTERED_AFTER_MS;
      if (mine && recent && !entry.enteredAfter)
        entry.enteredAfter = { name, at: now };
    }
  }

  /** Del más nuevo al más viejo, con cuántas veces se bloqueó ese navegador. */
  list({ businessId, from, limit }: Window): HistoryRow[] {
    const inWindow = [...this.entries.values()].filter(
      (e) => e.businessId === businessId && e.from >= from,
    );
    return inWindow
      .map((entry) => ({
        ...entry,
        timesBlocked: inWindow.filter((other) => sameBrowser(other, entry))
          .length,
      }))
      .reverse()
      .slice(0, limit);
  }
}

export class PinAttempts {
  private readonly devices = new Map<string, DeviceAttempts>();

  private static key(businessId: string, gate: Gate, code: string) {
    return `${businessId}:${gate}:${code}`;
  }

  fail(failure: Failure, now: number) {
    const key = PinAttempts.key(
      failure.businessId,
      failure.gate,
      failure.trace.code,
    );
    const device: DeviceAttempts = this.devices.get(key) ?? {
      ...failure.trace,
      key: randomUUID(),
      businessId: failure.businessId,
      gate: failure.gate,
      ip: null,
      ips: [],
      fails: [],
      blocks: [],
      blockedUntil: null,
      looksLike: null,
      identification: null,
      enteredAfter: null,
      unlock: null,
    };
    Object.assign(device, failure.trace);
    device.looksLike = failure.looksLike ?? device.looksLike;
    device.identification = failure.identification ?? device.identification;
    device.ip = failure.ip;
    if (failure.ip && !device.ips.includes(failure.ip))
      device.ips = lastOf([...device.ips, failure.ip], MAX_IPS_PER_DEVICE);
    device.fails = lastOf(
      [...device.fails.filter((m) => now - m < ATTEMPTS_RETENTION_MS), now],
      MAX_MOMENTS_PER_DEVICE,
    );
    putRecent(this.devices, key, device, MAX_DEVICES_WITH_ATTEMPTS);
  }

  blocked(block: DeviceBlock) {
    const device = this.devices.get(
      PinAttempts.key(block.businessId, block.gate, block.trace.code),
    );
    if (!device) return;
    device.blocks = lastOf(
      [...device.blocks, block.from],
      MAX_MOMENTS_PER_DEVICE,
    );
    device.blockedUntil = block.until;
    device.unlock = null;
    device.looksLike = block.looksLike ?? device.looksLike;
  }

  unlocked(block: DeviceBlock, unlock: UnlockNote) {
    const device = this.devices.get(
      PinAttempts.key(block.businessId, block.gate, block.trace.code),
    );
    if (!device) return;
    device.blockedUntil = null;
    device.unlock = unlock;
  }

  /** Un acierto desde ese navegador: casi seguro, quien estaba intentando. */
  entered({ businessId, gate, code, name }: Success, now: number) {
    const device = this.devices.get(PinAttempts.key(businessId, gate, code));
    if (!device || now - last(device.fails) > ENTERED_AFTER_MS) return;
    device.identification = name;
    if (!device.enteredAfter || device.enteredAfter.at < last(device.fails))
      device.enteredAfter = { name, at: now };
  }

  /** Una fila por equipo, del último intento más reciente al más viejo. */
  list(window: Window, now: number): AttemptRow[] {
    // Más atrás de la retención no se responde aunque se pida.
    const from = Math.max(window.from, now - ATTEMPTS_RETENTION_MS);
    return [...this.devices.values()]
      .filter(
        (d) => d.businessId === window.businessId && last(d.fails) >= from,
      )
      .map((d) => this.rowOf(d, from, now))
      .sort((a, b) => b.lastAttempt - a.lastAttempt)
      .slice(0, window.limit);
  }

  private rowOf(d: DeviceAttempts, from: number, now: number): AttemptRow {
    const fails = d.fails.filter((m) => m >= from);
    const lastAttempt = last(fails);
    // Si volvió a fallar después de entrar, ese "Después entró" ya no explica nada.
    const enteredAfter =
      d.enteredAfter && d.enteredAfter.at >= lastAttempt
        ? d.enteredAfter
        : null;
    return {
      key: d.key,
      gate: d.gate,
      device: d.device,
      network: d.network,
      location: d.location,
      ip: d.ip,
      ipCount: d.ips.length,
      failedAttempts: fails.length,
      firstAttempt: fails[0] ?? 0,
      lastAttempt,
      timesBlocked: d.blocks.filter((m) => m >= from).length,
      blockedNow: d.blockedUntil !== null && d.blockedUntil > now,
      looksLike: d.looksLike,
      identification: d.identification,
      enteredAfter,
      unlock: d.unlock,
    };
  }
}
