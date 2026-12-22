import { ipKey, IP_BLOCK_MS, FAILS_PER_IP, PinBrake } from './pin-brake';
import {
  drawV2Pin,
  formatPin,
  initialsOf,
  isEasyPin,
  isV2Pin,
  legacyAllowed,
  normalizePin,
} from './pin';

describe('PIN del médico de 3 iniciales y 6 dígitos (SPEC-37)', () => {
  it('iniciales (D1): 1.ª palabra + las 2 últimas', () => {
    expect(initialsOf('Juan Carlos Pérez Gil')).toBe('JPG');
    expect(initialsOf('Dra. María de los Ángeles Núñez')).toBe('MAN');
    expect(initialsOf('PÉREZ GIL JUAN')).toBe('PGJ');
  });

  it('iniciales con 2 palabras y con 1', () => {
    expect(initialsOf('Juan Pérez')).toBe('JPE');
    expect(initialsOf('Dr Odo')).toBe('ODO');
    expect(initialsOf('Al')).toBe('ALX');
    expect(initialsOf('Ñoño Ñu')).toBe('NNU');
    expect(initialsOf('')).toBe('XXX');
  });

  it('normaliza: mayúsculas, sin guion ni espacios', () => {
    for (const raw of [
      'jpg482193',
      'JPG-482193',
      'JPG 482193',
      ' jpg-482 193 ',
    ])
      expect(normalizePin(raw)).toBe('JPG482193');
    expect(isV2Pin('JPG482193')).toBe(true);
    expect(isV2Pin('482193')).toBe(false);
    expect(isV2Pin('JP4821933')).toBe(false);
    expect(normalizePin(42)).toBe('');
  });

  it('se muestra con guion', () => {
    expect(formatPin('JPG482193')).toBe('JPG-482193');
    expect(formatPin('482193')).toBe('482193');
  });

  it('sorteo: iniciales + 6 dígitos que no son fáciles', () => {
    const seq = [111111, 42];
    expect(drawV2Pin('Juan Pérez', () => seq.shift()!)).toBe('JPE000042');
    for (let i = 0; i < 200; i += 1) {
      const pin = drawV2Pin('Ana Gómez Ruiz');
      expect(isV2Pin(pin) && pin.startsWith('AGR')).toBe(true);
      expect(isEasyPin(pin.slice(3))).toBe(false);
    }
  });

  it('transición (D2): hasta la fecha, después no', () => {
    const until = '2026-12-28T23:59:59-05:00';
    expect(legacyAllowed(until, Date.parse('2026-12-20T00:00:00Z'))).toBe(true);
    expect(legacyAllowed(until, Date.parse('2026-12-30T00:00:00Z'))).toBe(
      false,
    );
    expect(legacyAllowed('no-es-fecha', Date.now())).toBe(false);
  });

  it('freno por IP: 10 fallos la bloquean 15 minutos a los equipos nuevos', () => {
    let now = 1_000_000;
    const brake = new PinBrake(() => now);
    const key = ipKey('1.2.3.4');
    brake.succeed('confiable-123');
    let last = null as ReturnType<PinBrake['fail']> | null;
    for (let i = 0; i < FAILS_PER_IP; i += 1) {
      last = brake.fail(key, `equipo-nuevo-${i}`);
      now += 1000;
    }
    expect(last?.tripped).toBe('ip');
    expect(brake.waitFor(key, 'otro-equipo-1')?.scope).toBe('ip');
    expect(brake.waitFor(key, 'confiable-123')).toBeNull();
    expect(brake.waitFor(ipKey('5.6.7.8'), 'otro-equipo-1')).toBeNull();
    now += IP_BLOCK_MS;
    expect(brake.waitFor(key, 'otro-equipo-1')).toBeNull();
  });
});
