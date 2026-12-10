import { wallClockOf } from '../../appointments/helpers/local-time';
import { Shift } from '../../professionals/interfaces/shift';
import {
  closingTimeOf,
  earliestClosing,
  latestTime,
  shiftThatCounts,
  ticketExpires,
} from './closing-time';

const TZ = 'America/Bogota';
const SETTINGS = {
  morningEnd: '12:00',
  afternoonEnd: '18:00',
  appointmentMinutes: 20,
  morningCutoff: '12:35',
  afternoonCutoff: '19:00',
  closeGraceMinutes: 30,
};
const hour = (d: Date) => wallClockOf(d, TZ).time;

describe('closingTimeOf', () => {
  it('fin de la jornada más la gracia', () => {
    const c = closingTimeOf(
      '2026-12-09',
      { shiftOfDay: Shift.AFTERNOON },
      SETTINGS,
      TZ,
    );
    expect(hour(c.at)).toBe('18:30');
  });

  it('nunca después del tope', () => {
    const c = closingTimeOf(
      '2026-12-09',
      { shiftOfDay: Shift.MORNING },
      SETTINGS,
      TZ,
    );
    expect(hour(c.at)).toBe('12:30');
    const late = closingTimeOf(
      '2026-12-09',
      { shiftOfDay: Shift.MORNING, lastAppointment: '11:50' },
      SETTINGS,
      TZ,
    );
    expect(hour(late.at)).toBe('12:35');
  });

  it('la última cita estira el cierre', () => {
    const c = closingTimeOf(
      '2026-12-09',
      { shiftOfDay: Shift.AFTERNOON, lastAppointment: '18:10' },
      SETTINGS,
      TZ,
    );
    expect(hour(c.at)).toBe('19:00');
    const d = closingTimeOf(
      '2026-12-09',
      { shiftOfDay: Shift.FULL_DAY, lastAppointment: '17:50' },
      SETTINGS,
      TZ,
    );
    expect(hour(d.at)).toBe('18:40');
  });

  it('jornada que cuenta: la de sus citas, la de su ficha o la tarde', () => {
    expect(
      shiftThatCounts({
        shiftOfDay: Shift.MORNING,
        usualShift: Shift.AFTERNOON,
      }),
    ).toBe(Shift.MORNING);
    expect(shiftThatCounts({ usualShift: Shift.MORNING })).toBe(Shift.MORNING);
    expect(shiftThatCounts({})).toBe(Shift.AFTERNOON);
  });

  it('latestTime', () => {
    expect(latestTime(['07:10', '11:50', '09:00'])).toBe('11:50');
    expect(latestTime([])).toBeNull();
  });
});

describe('ticketExpires', () => {
  const at = (h: string) => new Date(`2026-12-09T${h}:00-05:00`);
  const morning = closingTimeOf(
    '2026-12-09',
    { shiftOfDay: Shift.MORNING },
    SETTINGS,
    TZ,
  );
  const afternoon = closingTimeOf(
    '2026-12-09',
    { shiftOfDay: Shift.AFTERNOON },
    SETTINGS,
    TZ,
  );

  it('antes de la hora de cierre no vence; después sí', () => {
    const t = { calledAt: at('10:00') };
    expect(ticketExpires(t, morning, at('12:29'))).toBe(false);
    expect(ticketExpires(t, morning, at('12:30'))).toBe(true);
  });

  it('un llamado tardío espera su gracia', () => {
    const t = { calledAt: at('18:20') };
    expect(ticketExpires(t, afternoon, at('18:40'))).toBe(false);
    expect(ticketExpires(t, afternoon, at('18:50'))).toBe(true);
  });

  it('la gracia del llamado respeta el tope', () => {
    const t = { calledAt: at('12:30') };
    expect(ticketExpires(t, morning, at('12:34'))).toBe(false);
    expect(ticketExpires(t, morning, at('12:35'))).toBe(true);
  });

  it('un turno de ayer vence hoy', () => {
    const yesterday = closingTimeOf(
      '2026-12-08',
      { shiftOfDay: Shift.MORNING },
      SETTINGS,
      TZ,
    );
    expect(ticketExpires({ calledAt: null }, yesterday, at('07:00'))).toBe(
      true,
    );
  });

  it('earliestClosing: la menor entre mañana y tarde', () => {
    expect(hour(earliestClosing('2026-12-09', SETTINGS, TZ))).toBe('12:30');
  });
});
