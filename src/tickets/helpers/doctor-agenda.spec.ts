import { TicketStatus } from '../interfaces/ticket-status';
import { buildAgenda } from './doctor-agenda';

const at = (h: string) => new Date(`2026-12-09T${h}:00Z`);
const window = { today: '2026-12-09', now: '10:00', closing: '12:30' };

const row = (
  id: string,
  appt: string,
  ticket?: { status: TicketStatus; key?: string; autoClosed?: boolean },
) => ({
  appointment: { id, startsAt: at(appt) },
  ticket: ticket
    ? {
        id: `t-${id}`,
        code: `C-${id}`,
        status: ticket.status,
        date: '2026-12-09',
        autoClosed: ticket.autoClosed ?? false,
        closedBy: null,
        timesCalled: 1,
        arrivedAt: at(ticket.key ?? appt),
        queueKey: at(ticket.key ?? appt),
        appointmentAt: at(appt),
      }
    : null,
});

describe('buildAgenda', () => {
  it('ordena por grupo, puesto real y hora', () => {
    const agenda = buildAgenda(
      [
        row('a', '13:00'),
        row('b', '13:10', { status: TicketStatus.ATTENDED }),
        row('c', '13:20', { status: TicketStatus.WAITING }),
        // Tardío: va detrás del puntual aunque su cita sea antes.
        row('d', '13:05', { status: TicketStatus.WAITING, key: '13:40' }),
        row('e', '13:30', { status: TicketStatus.ATTENDED, autoClosed: true }),
        row('f', '13:40', { status: TicketStatus.CALLED }),
      ],
      window,
    );
    expect(agenda.map((e) => [e.appointment.id, e.group])).toEqual([
      ['f', 'IN_SERVICE'],
      ['c', 'WAITING'],
      ['d', 'WAITING'],
      ['e', 'NO_ANSWER'],
      ['b', 'ATTENDED'],
      ['a', 'NOT_ARRIVED'],
    ]);
    expect(agenda[1].queuePosition).toBe(1);
    expect(agenda[2].queuePosition).toBe(2);
    expect(agenda[3].recoverable).toBe(true);
    expect(agenda[0].recoverable).toBe(false);
  });

  it('pasado el plazo dice a qué hora terminó', () => {
    const [entry] = buildAgenda(
      [row('x', '13:00', { status: TicketStatus.ABSENT })],
      { ...window, now: '13:00' },
    );
    expect(entry.recoverable).toBe(false);
    expect(entry.recallEndedAt).toBe('12:30');
  });
});
