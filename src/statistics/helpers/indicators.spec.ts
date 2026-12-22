import {
  byKey,
  byVolume,
  fillDays,
  hasActivity,
  indicatorsOf,
  oneDecimal,
  percent,
  timeStats,
  type RawAppointmentRow,
  type RawTicketRow,
} from './indicators';

const row = (over: Partial<RawTicketRow>): RawTicketRow => ({
  key: null,
  tickets: '0',
  attended: '0',
  absent: '0',
  pending: '0',
  cancelled: '0',
  autoClosed: '0',
  waitAvg: null,
  waitMedian: null,
  waitP90: null,
  waitSamples: '0',
  serviceAvg: null,
  serviceMedian: null,
  serviceP90: null,
  serviceSamples: '0',
  ...over,
});

describe('SPEC-29 indicadores', () => {
  it('un día sin nada: todo en cero y los tiempos null (nunca 0)', () => {
    const i = indicatorsOf(undefined, undefined);
    expect(i.tickets).toBe(0);
    expect(i.noShowPercent).toBeNull();
    expect(i.attendedPercent).toBeNull();
    expect(i.waitMin).toEqual({
      avg: null,
      median: null,
      p90: null,
      samples: 0,
    });
    expect(i.serviceMin.avg).toBeNull();
  });

  it('convierte lo que da la base y calcula los porcentajes', () => {
    const appointment: RawAppointmentRow = {
      key: null,
      appointments: '450',
      noShows: '41',
    };
    const i = indicatorsOf(
      row({
        tickets: '412',
        attended: '371',
        absent: '18',
        pending: '23',
        cancelled: '6',
        autoClosed: '23',
        waitAvg: '14.236',
        waitMedian: '10.6',
        waitP90: '31.2',
        waitSamples: '389',
      }),
      appointment,
    );
    expect(i).toMatchObject({
      tickets: 412,
      attended: 371,
      absent: 18,
      pending: 23,
      cancelled: 6,
      autoClosed: 23,
      appointments: 450,
      noShows: 41,
      noShowPercent: 9.1,
      attendedPercent: 95.4,
    });
    expect(i.waitMin).toEqual({ avg: 14.2, median: 11, p90: 31, samples: 389 });
  });

  it('el porcentaje de atendidos es sobre los cerrados (atendidos + ausentes)', () => {
    expect(percent(1, 2)).toBe(50);
    expect(percent(0, 0)).toBeNull();
    expect(percent(2, 3)).toBe(66.7);
  });

  it('sin muestras, el tiempo es null aunque la base diga otra cosa', () => {
    expect(timeStats('3', '3', '3', '0').avg).toBeNull();
    expect(oneDecimal(null)).toBeNull();
    expect(oneDecimal('0')).toBe(0);
  });

  it('byDay trae todos los días del periodo, también los vacíos', () => {
    const days = fillDays(
      '2026-12-01',
      '2026-12-03',
      byKey([
        row({
          key: '2026-12-02',
          tickets: '5',
          attended: '4',
          waitAvg: '7.25',
          waitSamples: '5',
        }),
      ]),
      byKey([{ key: '2026-12-03', appointments: '2', noShows: '1' }]),
    );
    expect(days).toEqual([
      {
        date: '2026-12-01',
        tickets: 0,
        attended: 0,
        noShows: 0,
        waitAvgMin: null,
      },
      {
        date: '2026-12-02',
        tickets: 5,
        attended: 4,
        noShows: 0,
        waitAvgMin: 7.3,
      },
      {
        date: '2026-12-03',
        tickets: 0,
        attended: 0,
        noShows: 1,
        waitAvgMin: null,
      },
    ]);
  });

  it('un grupo con solo citas o solo cancelados tiene actividad', () => {
    expect(
      hasActivity(
        indicatorsOf(undefined, { key: 'x', appointments: '1', noShows: '1' }),
      ),
    ).toBe(true);
    expect(hasActivity(indicatorsOf(row({ cancelled: '1' }), undefined))).toBe(
      true,
    );
    expect(hasActivity(indicatorsOf(undefined, undefined))).toBe(false);
  });

  it('ordena por volumen y luego por nombre', () => {
    const list = [
      { name: 'B', tickets: 1 },
      { name: 'A', tickets: 1 },
      { name: 'C', tickets: 5 },
    ].sort(byVolume);
    expect(list.map((x) => x.name)).toEqual(['C', 'A', 'B']);
  });
});
