import {
  BrakeScope,
  DEVICE_BLOCK_MS,
  FAILS_PER_BUSINESS,
  FAILS_ON_SERVER,
  PinBrake,
  TOTAL_WINDOW_MS,
} from './pin-brake';
import { drawPin, isEasyPin, isValidPin, whyNotChoosePin } from './pin';

describe('PIN del médico (SPEC-14)', () => {
  it('forma: seis dígitos, solo números', () => {
    expect(isValidPin('482913')).toBe(true);
    for (const bad of ['48291', '4829134', '48a913', ' 48291', 482913])
      expect(isValidPin(bad)).toBe(false);
  });

  it('fáciles: todos iguales o en escalera, en los dos sentidos', () => {
    for (const easy of [
      '000000',
      '777777',
      '123456',
      '456789',
      '654321',
      '987654',
    ])
      expect(isEasyPin(easy)).toBe(true);
    for (const ok of ['482913', '123457', '112233'])
      expect(isEasyPin(ok)).toBe(false);
  });

  it('el sorteo nunca da uno fácil y rellena con ceros', () => {
    const sequence = [111111, 123456, 42];
    expect(drawPin(() => sequence.shift()!)).toBe('000042');
    for (let i = 0; i < 200; i++) {
      const pin = drawPin();
      expect(isValidPin(pin) && !isEasyPin(pin)).toBe(true);
    }
  });

  it('escrito a mano: mal formado o fácil se rechaza con su texto', () => {
    expect(whyNotChoosePin('12345')).toBe(
      'El PIN debe tener 6 dígitos, solo números.',
    );
    expect(whyNotChoosePin('222222')).toContain('demasiado fácil');
    expect(whyNotChoosePin('482913')).toBeNull();
  });
});

describe('Frenos de la entrada con PIN (SPEC-14)', () => {
  let now = 0;
  const brake = () => new PinBrake(() => now);
  beforeEach(() => (now = 1_000_000));

  it('4 fallos seguidos bloquean el equipo 5 min desde el cuarto; otro equipo sigue', () => {
    const b = brake();
    expect([1, 2, 3].map(() => b.fail('neg', 'eq1').remaining)).toEqual([
      3, 2, 1,
    ]);
    const fourth = b.fail('neg', 'eq1');
    expect(fourth.wait).toEqual({
      scope: 'device',
      until: now + DEVICE_BLOCK_MS,
    });
    expect(b.waitFor('neg', 'eq2')).toBeNull();
    now += DEVICE_BLOCK_MS + 1;
    expect(b.waitFor('neg', 'eq1')).toBeNull();
  });

  it('un acierto borra los fallos del equipo', () => {
    const b = brake();
    b.fail('neg', 'eq1');
    b.fail('neg', 'eq1');
    b.succeed('eq1');
    expect(b.fail('neg', 'eq1').remaining).toBe(3);
  });

  it('30 fallos del negocio en 15 min bloquean equipos nuevos, no los de confianza ni otro negocio', () => {
    const b = brake();
    b.succeed('confianza');
    let tripped: BrakeScope | null = null;
    for (let i = 0; i < FAILS_PER_BUSINESS; i++)
      tripped = b.fail('neg', `atacante-${i}`).tripped ?? tripped;
    expect(tripped).toBe('business');
    expect(b.waitFor('neg', 'nuevo')?.scope).toBe('business');
    expect(b.waitFor('neg', null)?.scope).toBe('business');
    expect(b.waitFor('neg', 'confianza')).toBeNull();
    expect(b.waitFor('otro', 'nuevo')).toBeNull();
  });

  it('los fallos viejos salen de la ventana de 15 min', () => {
    const b = brake();
    for (let i = 0; i < FAILS_PER_BUSINESS - 1; i++) b.fail('neg', `a-${i}`);
    now += TOTAL_WINDOW_MS + 1;
    expect(b.fail('neg', 'b').tripped).toBeNull();
  });

  it('el tope del servidor frena a quien recorre negocios', () => {
    const b = brake();
    let tripped: BrakeScope | null = null;
    for (let i = 0; i < FAILS_ON_SERVER; i++)
      tripped = b.fail(`code:n${i}`, `x-${i}`).tripped ?? tripped;
    expect(tripped).toBe('server');
    expect(b.waitFor('code:cualquiera', 'nuevo')?.scope).toBe('server');
  });
});
