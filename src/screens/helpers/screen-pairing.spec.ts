import {
  drawPairingCode,
  isPairingCode,
  normalizePairingCode,
  SlidingLimit,
} from './screen-pairing';

describe('Código del televisor sin vincular (SPEC-37)', () => {
  it('seis dígitos, con ceros a la izquierda', () => {
    expect(drawPairingCode(() => 42)).toBe('000042');
    for (let i = 0; i < 100; i += 1)
      expect(isPairingCode(drawPairingCode())).toBe(true);
  });

  it('acepta el código con espacios o guion', () => {
    expect(normalizePairingCode('482 193')).toBe('482193');
    expect(normalizePairingCode('482-193')).toBe('482193');
    expect(isPairingCode(normalizePairingCode('48219'))).toBe(false);
    expect(normalizePairingCode(undefined)).toBe('');
  });

  it('tope por ventana: 10 golpes y espera', () => {
    let now = 0;
    const limit = new SlidingLimit(10, 60_000, () => now);
    for (let i = 0; i < 10; i += 1) {
      expect(limit.waitFor('a')).toBeNull();
      limit.hit('a');
      now += 1000;
    }
    expect(limit.waitFor('a')).toBe(50_000);
    expect(limit.waitFor('b')).toBeNull();
    now = 60_001;
    expect(limit.waitFor('a')).toBeNull();
  });
});
