/**
 * Los frenos de la entrada con PIN (SPEC-14; monolito: `freno-pin.ts`). Con
 * el PIN viejo, nunca por IP (todo el negocio sale por una sola); con el
 * nuevo (SPEC-37), por IP, porque no se sabe el negocio hasta acertar.
 *
 * - Por equipo: 4 PIN equivocados SEGUIDOS lo bloquean 5 minutos desde el
 *   cuarto. Un acierto los borra.
 * - En total, por negocio (D3): 30 fallos en 15 minutos bloquean 5 minutos a
 *   los equipos NUEVOS; los de confianza (donde ya entró un médico) siguen.
 * - Tope del servidor: 300 fallos en 15 minutos, igual, contra quien recorre
 *   códigos de negocio. Con el PIN nuevo son 3000 (SPEC-57): sus 17 mil millones
 *   de combinaciones no se adivinan, y con 300 bastaban treinta conexiones para
 *   dejar sin entrar a los equipos nuevos de todos los hospitales.
 *
 * En memoria, por proceso: se pierde al reiniciar, y está bien (es una
 * ventana de minutos contra la fuerza bruta).
 */
import { networkOf } from '../../security/helpers/network-of';

export const FAILS_PER_DEVICE = 4;
export const DEVICE_BLOCK_MS = 5 * 60 * 1000;
export const FAILS_PER_BUSINESS = 30;
/** Televisores (SPEC-20, monolito `freno-pin.ts`): PIN de 3 dígitos, frena antes. */
export const SCREEN_FAILS_PER_BUSINESS = 20;
export const FAILS_ON_SERVER = 300;
export const FAILS_ON_SERVER_BY_IP = 3000;
/**
 * SPEC-37, regla 9: con el PIN nuevo no se sabe el negocio hasta acertar, así
 * que el freno total va por IP: 10 fallos en 15 minutos la bloquean 15.
 */
export const FAILS_PER_IP = 10;
export const IP_BLOCK_MS = 15 * 60 * 1000;
export const ipKey = (ip: string | null) => `ip:${networkOf(ip) ?? 'sin-ip'}`;
const isIpKey = (key: string) => key.startsWith('ip:');
export const TOTAL_WINDOW_MS = 15 * 60 * 1000;
export const TOTAL_BLOCK_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 50_000;

interface DeviceState {
  fails: number;
  blockedUntil: number;
  touchedAt: number;
}

interface TotalState {
  fails: number[];
  blockedUntil: number;
}

export type BrakeScope = 'device' | 'business' | 'ip' | 'server';

export interface Wait {
  scope: BrakeScope;
  until: number;
}

export interface FailResult {
  /** Intentos que le quedan a ese equipo antes de bloquearse. */
  remaining: number;
  /** Si con este fallo quedó bloqueado algo. */
  wait: Wait | null;
  /** Saltó ahora el freno total (para apuntarlo una sola vez). */
  tripped: BrakeScope | null;
}

const SERVER = '*';
const SERVER_BY_IP = '*ip';

/** Lo que cambia entre puertas: el televisor frena antes por negocio (SPEC-20). */
export interface BrakeLimits {
  failsPerBusiness: number;
}

export class PinBrake {
  private readonly devices = new Map<string, DeviceState>();
  private readonly totals = new Map<string, TotalState>();
  private readonly trusted = new Set<string>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limits: BrakeLimits = {
      failsPerBusiness: FAILS_PER_BUSINESS,
    },
  ) {}

  /** Si este equipo puede intentar; si no, hasta cuándo y por qué. */
  waitFor(businessKey: string, device: string | null): Wait | null {
    const now = this.now();
    const own = device ? this.devices.get(device) : undefined;
    if (own && own.blockedUntil > now)
      return { scope: 'device', until: own.blockedUntil };
    if (device && this.trusted.has(device)) return null;
    for (const [key, scope] of [
      [businessKey, isIpKey(businessKey) ? 'ip' : 'business'],
      [isIpKey(businessKey) ? SERVER_BY_IP : SERVER, 'server'],
    ] as const) {
      const total = this.totals.get(key);
      if (total && total.blockedUntil > now)
        return { scope, until: total.blockedUntil };
    }
    return null;
  }

  fail(businessKey: string, device: string | null): FailResult {
    const now = this.now();
    let remaining = FAILS_PER_DEVICE;
    let wait: Wait | null = null;
    if (device) {
      const state = this.devices.get(device) ?? {
        fails: 0,
        blockedUntil: 0,
        touchedAt: now,
      };
      state.fails += 1;
      state.touchedAt = now;
      if (state.fails >= FAILS_PER_DEVICE) {
        state.fails = 0;
        state.blockedUntil = now + DEVICE_BLOCK_MS;
        wait = { scope: 'device', until: state.blockedUntil };
      }
      remaining = wait ? 0 : FAILS_PER_DEVICE - state.fails;
      this.devices.set(device, state);
    }
    let tripped: BrakeScope | null = null;
    const byIp = isIpKey(businessKey);
    for (const [key, scope, limit, blockMs] of [
      [
        businessKey,
        byIp ? 'ip' : 'business',
        byIp ? FAILS_PER_IP : this.limits.failsPerBusiness,
        byIp ? IP_BLOCK_MS : TOTAL_BLOCK_MS,
      ],
      [
        byIp ? SERVER_BY_IP : SERVER,
        'server',
        byIp ? FAILS_ON_SERVER_BY_IP : FAILS_ON_SERVER,
        TOTAL_BLOCK_MS,
      ],
    ] as const) {
      const total = this.totals.get(key) ?? { fails: [], blockedUntil: 0 };
      total.fails = total.fails.filter((t) => t > now - TOTAL_WINDOW_MS);
      total.fails.push(now);
      if (total.fails.length >= limit && total.blockedUntil <= now) {
        total.blockedUntil = now + blockMs;
        total.fails = [];
        tripped ??= scope;
      }
      this.totals.set(key, total);
    }
    this.prune(now);
    return {
      remaining,
      wait: wait ?? this.waitFor(businessKey, device),
      tripped,
    };
  }

  /** Un acierto borra los fallos del equipo y lo vuelve de confianza. */
  succeed(device: string | null) {
    if (!device) return;
    this.devices.delete(device);
    this.trusted.add(device);
  }

  /** El administrador levantó el bloqueo (SPEC-17): ese equipo vuelve a empezar. */
  release(device: string) {
    this.devices.delete(device);
  }

  private prune(now: number) {
    if (this.devices.size > MAX_ENTRIES)
      for (const [key, state] of this.devices)
        if (
          state.blockedUntil <= now &&
          state.touchedAt < now - TOTAL_WINDOW_MS
        )
          this.devices.delete(key);
    if (this.trusted.size > MAX_ENTRIES) this.trusted.clear();
    if (this.totals.size > MAX_ENTRIES)
      for (const [key, total] of this.totals)
        if (total.blockedUntil <= now) this.totals.delete(key);
  }
}

/** Minutos que faltan, redondeados hacia arriba (al menos 1). */
export function minutesLeft(until: number, now: number): number {
  return Math.max(1, Math.ceil((until - now) / 60_000));
}
