import { BadRequestException } from '@nestjs/common';
import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';
import { Shift } from '../../professionals/interfaces/shift';
import { CLOSED_BY_END_OF_DAY } from '../../tickets/helpers/calls';
import { TicketStatus } from '../../tickets/interfaces/ticket-status';
import {
  currentTicketByAppointment,
  doctorsByDay,
  historyStatusOf,
  type HistoryTicket,
  type RowForCount,
  unconfirmedCloseOf,
} from './history';
import { boundPeriod, daysIn, MAX_DAYS } from './period';
import { markOf, recallTexts } from './recalls';

const HOURS = {
  morningStart: '07:00',
  morningEnd: '12:00',
  afternoonStart: '14:00',
  afternoonEnd: '18:00',
};

let seq = 0;
function ticket(over: Partial<HistoryTicket> = {}): HistoryTicket {
  seq += 1;
  return {
    id: `t${seq}`,
    appointmentId: null,
    professionalId: 'A',
    status: TicketStatus.ATTENDED,
    date: '2026-12-01',
    arrivedAt: new Date(
      `2026-12-01T13:${String(seq % 60).padStart(2, '0')}:00Z`,
    ),
    arrivalTime: '08:00',
    autoClosed: false,
    closedBy: 'A',
    ...over,
  };
}

function row(over: Partial<RowForCount> = {}): RowForCount {
  seq += 1;
  return {
    appointmentId: `c${seq}`,
    date: '2026-12-01',
    time: '08:00',
    professionalId: 'A',
    status: 'NOT_ARRIVED',
    movedFrom: null,
    ...over,
  };
}

describe('periodo (SPEC-27)', () => {
  const today = '2026-12-09';

  it('sin fechas: ayer en el Historial, hoy en los Reportes', () => {
    expect(boundPeriod({}, today, 'yesterday')).toEqual({
      from: '2026-12-08',
      to: '2026-12-08',
    });
    expect(boundPeriod({}, today, 'today')).toEqual({
      from: today,
      to: today,
    });
  });

  it('con una punta: hasta hoy, o desde 91 días antes', () => {
    expect(boundPeriod({ from: '2026-12-01' }, today, 'today')).toEqual({
      from: '2026-12-01',
      to: today,
    });
    const { from, to } = boundPeriod({ to: today }, today, 'today');
    expect(daysIn(from, to)).toBe(MAX_DAYS);
  });

  it('92 días pasa, 93 no; al revés y mal formada son 400', () => {
    expect(() =>
      boundPeriod({ from: '2026-09-09', to: '2026-12-09' }, today, 'today'),
    ).not.toThrow();
    expect(() =>
      boundPeriod({ from: '2026-09-08', to: '2026-12-09' }, today, 'today'),
    ).toThrow(BadRequestException);
    expect(() =>
      boundPeriod({ from: '2026-12-09', to: '2026-12-08' }, today, 'today'),
    ).toThrow('posterior');
    expect(() => boundPeriod({ from: '2026-02-30' }, today, 'today')).toThrow(
      'AAAA-MM-DD',
    );
  });
});

describe('estado de cada cita', () => {
  it('el turno manda; sin turno, la cita', () => {
    const scheduled = { status: AppointmentStatus.SCHEDULED };
    const arrived = { status: AppointmentStatus.ARRIVED };
    expect(historyStatusOf(arrived, { status: TicketStatus.ATTENDED })).toBe(
      'ATTENDED',
    );
    expect(historyStatusOf(arrived, { status: TicketStatus.ABSENT })).toBe(
      'ABSENT',
    );
    expect(historyStatusOf(arrived, { status: TicketStatus.CALLED })).toBe(
      'UNCLOSED',
    );
    expect(historyStatusOf(arrived, undefined)).toBe('UNCLOSED');
    expect(
      historyStatusOf({ status: AppointmentStatus.ATTENDED }, undefined),
    ).toBe('ATTENDED');
    expect(historyStatusOf(scheduled, undefined)).toBe('NOT_ARRIVED');
  });

  it('turno vigente: el más reciente que no se canceló', () => {
    const old = ticket({
      appointmentId: 'c',
      status: TicketStatus.WAITING,
      arrivedAt: new Date('2026-12-01T13:00:00Z'),
    });
    const fresh = ticket({
      appointmentId: 'c',
      arrivedAt: new Date('2026-12-01T14:00:00Z'),
    });
    const cancelled = ticket({
      appointmentId: 'c',
      status: TicketStatus.CANCELLED,
      arrivedAt: new Date('2026-12-01T15:00:00Z'),
    });
    expect(currentTicketByAppointment([old, fresh, cancelled]).get('c')).toBe(
      fresh,
    );
  });

  it('cierre sin confirmar: por "Siguiente" o por fin de jornada', () => {
    const base = { status: TicketStatus.ATTENDED, autoClosed: true };
    expect(unconfirmedCloseOf({ ...base, closedBy: 'A' })).toBe('NEXT');
    expect(
      unconfirmedCloseOf({ ...base, closedBy: CLOSED_BY_END_OF_DAY }),
    ).toBe('END_OF_DAY');
    expect(
      unconfirmedCloseOf({ ...base, autoClosed: false, closedBy: 'A' }),
    ).toBeNull();
    expect(unconfirmedCloseOf(undefined)).toBeNull();
  });
});

describe('médicos por día', () => {
  it('3 citas suyas + 3 que le pasaron, los 6 atendidos', () => {
    const own = [1, 2, 3].map(() => row({ status: 'ATTENDED' }));
    const fromB = [1, 2, 3].map(() =>
      row({ professionalId: 'B', status: 'ATTENDED' }),
    );
    const tickets = [
      ...own.map((r) => ticket({ appointmentId: r.appointmentId })),
      ...fromB.map((r) => ticket({ appointmentId: r.appointmentId })),
    ];
    const days = doctorsByDay([...own, ...fromB], tickets, HOURS);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      professionalId: 'A',
      scheduled: 6,
      attended: 6,
      moved: 3,
      unclosed: 0,
    });
  });

  it('turno sin cita es del médico que lo atendió; cada cuenta cuadra', () => {
    const rows = [
      row({ status: 'NOT_ARRIVED', time: '07:30' }),
      row({ status: 'ABSENT', time: '15:00' }),
      row({ status: 'UNCLOSED' }),
    ];
    const tickets = [
      ticket({
        appointmentId: rows[1].appointmentId,
        status: TicketStatus.ABSENT,
      }),
      ticket({
        appointmentId: rows[2].appointmentId,
        status: TicketStatus.WAITING,
      }),
      ticket({ appointmentId: null, arrivalTime: '09:00' }),
    ];
    const [day] = doctorsByDay(rows, tickets, HOURS);
    expect(day).toMatchObject({
      scheduled: 4,
      attended: 1,
      absent: 1,
      notArrived: 1,
      unclosed: 1,
      moved: 1,
      shift: Shift.FULL_DAY,
      from: '07:30',
      to: '15:00',
    });
    expect(day.attended + day.absent + day.notArrived + day.unclosed).toBe(
      day.scheduled,
    );
  });

  it('lo más reciente arriba', () => {
    const days = doctorsByDay(
      [row({ date: '2026-12-01' }), row({ date: '2026-12-03' })],
      [],
      HOURS,
    );
    expect(days.map((d) => d.date)).toEqual(['2026-12-03', '2026-12-01']);
  });
});

describe('rellamados', () => {
  it('texto por turno, en orden de hora y en la zona del negocio', () => {
    const texts = recallTexts(
      [
        {
          ticketId: 'x',
          at: new Date('2026-12-01T16:00:00Z'),
          office: 'CONS 02',
        },
        {
          ticketId: 'x',
          at: new Date('2026-12-01T15:30:00Z'),
          office: 'CONS 04',
        },
        { ticketId: 'y', at: new Date('2026-12-01T15:00:00Z'), office: null },
      ],
      'America/Bogota',
    );
    expect(texts.get('x')).toBe('CONS 04 · 10:30, CONS 02 · 11:00');
    expect(texts.get('y')).toBe('Sin consultorio · 10:00');
  });

  it('un evento sin ticketId no cuenta', () => {
    expect(markOf({ occurredAt: new Date(), detail: null })).toBeNull();
    expect(
      markOf({
        occurredAt: new Date(0),
        detail: { ticketId: 't', consultorio: 'C1' },
      }),
    ).toEqual({ ticketId: 't', at: new Date(0), office: 'C1' });
  });
});
