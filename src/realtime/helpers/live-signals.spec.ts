import type { LiveSignal } from '../interfaces/realtime-event';
import {
  personKey,
  signalForPerson,
  SUPPORT_PERSON,
} from '../interfaces/realtime-event';
import { LiveSignals, PRESENCE_GRACE_MS } from './live-signals';

const TYPING: LiveSignal = {
  type: 'support.typing',
  ticketId: 't1',
  person: 'user:u1',
};

describe('en línea y escribiendo (SPEC-59)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const setup = () => {
    const seen: string[] = [];
    const signals = new LiveSignals((person, online) =>
      seen.push(`${person} ${online ? 'entra' : 'sale'}`),
    );
    const join = (channel: string, person: string, got: LiveSignal[] = []) =>
      signals.join(channel, {
        person,
        hears: (s) => signalForPerson(s, { person }),
        send: (s) => got.push(s),
      });
    return { seen, signals, join };
  };

  it('dos pestañas son una sola persona', () => {
    const { seen, signals, join } = setup();
    const first = join('b1', 'user:u1');
    const second = join('b1', 'user:u1');
    first();
    jest.advanceTimersByTime(PRESENCE_GRACE_MS * 2);
    expect(signals.isOnline('user:u1')).toBe(true);
    second();
    jest.advanceTimersByTime(PRESENCE_GRACE_MS);
    expect(signals.isOnline('user:u1')).toBe(false);
    expect(seen).toEqual(['user:u1 entra', 'user:u1 sale']);
  });

  it('el reciclado del canal no la saca', () => {
    const { seen, signals, join } = setup();
    const leave = join('b1', 'user:u1');
    leave();
    leave();
    jest.advanceTimersByTime(PRESENCE_GRACE_MS - 1);
    expect(signals.isOnline('user:u1')).toBe(true);
    join('b1', 'user:u1');
    jest.advanceTimersByTime(PRESENCE_GRACE_MS * 2);
    expect(signals.isOnline('user:u1')).toBe(true);
    expect(seen).toEqual(['user:u1 entra']);
  });

  it('solo le llega a quien abrió el ticket, en su negocio', () => {
    const { signals, join } = setup();
    const mine: LiveSignal[] = [];
    const other: LiveSignal[] = [];
    const elsewhere: LiveSignal[] = [];
    join('b1', 'user:u1', mine);
    join('b1', 'user:u2', other);
    join('b2', 'user:u1', elsewhere);
    signals.send('b1', TYPING);
    expect(mine).toEqual([TYPING]);
    expect(other).toEqual([]);
    expect(elsewhere).toEqual([]);
  });

  it('el administrador ve los de su institución, y todos si el soporte está', () => {
    const admin = { person: 'user:a1', seesAll: true };
    expect(signalForPerson(TYPING, admin)).toBe(true);
    const online: LiveSignal = {
      type: 'support.presence',
      person: SUPPORT_PERSON,
      online: true,
    };
    expect(signalForPerson(online, { person: 'user:u2' })).toBe(true);
    // Que un compañero esté conectado no es asunto suyo.
    expect(signalForPerson({ ...online, person: 'user:u1' }, admin)).toBe(
      false,
    );
  });

  it('la clave distingue al personal del médico', () => {
    expect(personKey({ userId: 'x', professionalId: null })).toBe('user:x');
    expect(personKey({ userId: null, professionalId: 'x' })).toBe('doctor:x');
  });
});
