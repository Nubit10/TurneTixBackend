import { instantOf, wallClockOf } from './local-time';

/** Lo que dice `Intl` sin atajos: la referencia. */
const reference = (instant: Date, timeZone: string) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
  };
};

describe('la hora del negocio (SPEC-57)', () => {
  it.each([
    'America/Bogota',
    'America/New_York',
    'Europe/Madrid',
    'Asia/Kathmandu',
    'Australia/Lord_Howe',
  ])('en %s da lo mismo que Intl, también en los cambios de horario', (tz) => {
    const start = Date.UTC(2026, 0, 1);
    for (let i = 0; i < 3000; i += 1) {
      const instant = new Date(start + i * 3 * 3_600_000 + (i % 60) * 60_000);
      expect(wallClockOf(instant, tz)).toEqual(reference(instant, tz));
    }
  });

  it('va y vuelve', () => {
    const instant = instantOf('2026-12-25', '13:05', 'America/Bogota');
    expect(instant.toISOString()).toBe('2026-12-25T18:05:00.000Z');
    expect(wallClockOf(instant, 'America/Bogota')).toEqual({
      date: '2026-12-25',
      time: '13:05',
    });
  });

  it('convierte 40 000 fechas en un instante', () => {
    const start = Date.UTC(2026, 9, 1);
    const from = performance.now();
    for (let i = 0; i < 40_000; i += 1)
      wallClockOf(new Date(start + i * 180_000), 'America/Bogota');
    expect(performance.now() - from).toBeLessThan(500);
  });
});
