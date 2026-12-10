import { Capacity, limitFrom } from './capacity';
import { KEPT_EVENTS, RealtimeHub, RESENDABLE_MS } from './hub';
import {
  msToNextMidnight,
  recycleMs,
  RECYCLE_MAX_MS,
  RECYCLE_MIN_MS,
} from './timing';

const SETTINGS = { type: 'settings.changed' } as const;

describe('hub', () => {
  it('cada negocio recibe solo lo suyo, con marca consecutiva por negocio', () => {
    const hub = new RealtimeHub();
    const a: string[] = [];
    const b: string[] = [];
    hub.subscribe('a', (_e, mark) => a.push(mark));
    hub.subscribe('b', (_e, mark) => b.push(mark));
    hub.publish('a', SETTINGS);
    hub.publish('a', SETTINGS);
    hub.publish('b', SETTINGS);
    expect(a).toEqual([`${hub.boot}.1`, `${hub.boot}.2`]);
    expect(b).toEqual([`${hub.boot}.1`]);
  });

  it('un oyente que falla no le quita el aviso a los demás', () => {
    const errors: unknown[] = [];
    const hub = new RealtimeHub((e) => errors.push(e));
    const got: string[] = [];
    hub.subscribe('a', () => {
      throw new Error('roto');
    });
    hub.subscribe('a', (_e, m) => got.push(m));
    hub.publish('a', SETTINGS);
    expect(got).toHaveLength(1);
    expect(errors).toHaveLength(1);
  });

  it('desuscribir deja de recibir', () => {
    const hub = new RealtimeHub();
    const got: string[] = [];
    const off = hub.subscribe('a', (_e, m) => got.push(m));
    off();
    hub.publish('a', SETTINGS);
    expect(got).toHaveLength(0);
    expect(hub.businessesListening()).toEqual([]);
  });

  it('reanudar: lo perdido en orden, nada perdido, o no se puede garantizar', () => {
    const hub = new RealtimeHub();
    const m1 = hub.publish('a', SETTINGS, 0);
    const m2 = hub.publish('a', { type: 'day.changed' }, 10);
    const m3 = hub.publish('a', { type: 'board.changed' }, 20);
    expect(hub.since('a', m1, 30)?.map((x) => x.mark)).toEqual([m2, m3]);
    expect(hub.since('a', m3, 30)).toEqual([]);
    expect(hub.since('a', null, 30)).toBeNull();
    expect(hub.since('a', 'otro.1', 30)).toBeNull();
    expect(hub.since('a', `${hub.boot}.99`, 30)).toBeNull();
    expect(hub.since('a', `${hub.boot}.x`, 30)).toBeNull();
    // La marca de un negocio no sirve en otro.
    expect(hub.since('b', m1, 30)).toBeNull();
    // Viejos: relee todo.
    expect(hub.since('a', m1, 10 + RESENDABLE_MS + 1)).toBeNull();
  });

  it('descartados del búfer: no se puede garantizar', () => {
    const hub = new RealtimeHub();
    const first = hub.publish('a', SETTINGS, 0);
    for (let i = 0; i < KEPT_EVENTS + 1; i++) hub.publish('a', SETTINGS, 0);
    expect(hub.since('a', first, 0)).toBeNull();
  });
});

describe('aforo', () => {
  it('tope total y por origen; soltar es idempotente', () => {
    const cap = new Capacity(2, 1);
    const one = cap.take('1.1.1.1');
    expect(one.admitted).toBe(true);
    expect(cap.take('1.1.1.1')).toEqual({
      admitted: false,
      reason: 'aforo_por_origen',
    });
    const two = cap.take(null);
    expect(two.admitted).toBe(true);
    expect(cap.take('2.2.2.2')).toEqual({
      admitted: false,
      reason: 'aforo_global',
    });
    if (one.admitted) {
      one.seat.release();
      one.seat.release();
    }
    expect(cap.open).toBe(1);
    expect(cap.take('1.1.1.1').admitted).toBe(true);
  });

  it('el apunte de rechazo, uno cada 10 s', () => {
    const cap = new Capacity(1, 1);
    expect(cap.shouldLogRejection(20_000)).toBe(true);
    expect(cap.shouldLogRejection(25_000)).toBe(false);
    expect(cap.shouldLogRejection(30_001)).toBe(true);
  });

  it('un tope inválido del entorno no apaga la protección', () => {
    expect(limitFrom('abc', 4000)).toBe(4000);
    expect(limitFrom('0', 4000)).toBe(4000);
    expect(limitFrom('-3', 4000)).toBe(4000);
    expect(limitFrom('25', 4000)).toBe(25);
    expect(limitFrom(undefined, 4000)).toBe(4000);
  });
});

describe('tiempos', () => {
  it('reciclado entre 4 y 6 minutos', () => {
    expect(recycleMs(0)).toBe(RECYCLE_MIN_MS);
    expect(recycleMs(0.999999)).toBeLessThan(RECYCLE_MAX_MS);
  });

  it('medianoche en la zona del negocio, un segundo después', () => {
    // 23:00 en Bogotá (UTC-5) = 04:00 UTC del día siguiente.
    const now = Date.parse('2026-12-09T04:00:00Z');
    expect(msToNextMidnight('America/Bogota', now)).toBe(60 * 60_000 + 1000);
    // En Madrid (UTC+1) a esa hora son las 05:00: faltan 19 h.
    expect(msToNextMidnight('Europe/Madrid', now)).toBe(
      19 * 60 * 60_000 + 1000,
    );
  });
});

describe('hub: la última marca', () => {
  it('sin eventos, <boot>.0, que vale como "al día"', () => {
    const hub = new RealtimeHub();
    expect(hub.latest('a')).toBe(`${hub.boot}.0`);
    expect(hub.since('a', hub.latest('a'))).toEqual([]);
    const m = hub.publish('a', SETTINGS);
    expect(hub.latest('a')).toBe(m);
    expect(hub.since('a', `${hub.boot}.0`)?.map((x) => x.mark)).toEqual([m]);
  });
});
