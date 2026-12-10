import { TicketStatus } from '../interfaces/ticket-status';
import {
  ahead,
  arrivedLate,
  currentTicketOf,
  missedAppointment,
  nextCode,
  QueueSpot,
  queueKeyOnArrival,
  ticketOrder,
} from './queue';

const at = (hhmm: string, ms = 0) =>
  new Date(new Date(`2026-12-09T${hhmm}:00Z`).getTime() + ms);

/** Simula llegadas en orden, como la base: cada una ve las que ya esperan. */
function arrive(list: { code: string; cita: string; llega: string }[]) {
  const queue: (QueueSpot & { id: string })[] = [];
  for (const { code, cita, llega } of list) {
    const appointmentAt = at(cita);
    const arrivedAt = at(llega);
    queue.push({
      id: code,
      code,
      appointmentAt,
      arrivedAt,
      queueKey: queueKeyOnArrival({ appointmentAt, arrivedAt, waiting: queue }),
    });
  }
  return queue;
}
const order = (queue: QueueSpot[]) =>
  [...queue].sort(ticketOrder).map((t) => t.code);

describe('Fila del médico (SPEC-13)', () => {
  it('llegar a la hora exacta es a tiempo; un instante después, tarde', () => {
    expect(arrivedLate(at('07:00'), at('07:00'))).toBe(false);
    expect(arrivedLate(at('07:00'), at('07:00', 1))).toBe(true);
  });

  it('a tiempo: la clave es la hora de la cita, sin importar la llegada', () => {
    const [t] = arrive([{ code: 'C-001', cita: '07:10', llega: '06:40' }]);
    expect(t.queueKey).toEqual(at('07:10'));
    expect(missedAppointment(t)).toBe(false);
  });

  it('llegadas antes de hora en orden cruzado: manda la hora de la cita', () => {
    const q = arrive([
      { code: 'C-001', cita: '07:20', llega: '06:30' },
      { code: 'C-002', cita: '07:00', llega: '06:50' },
      { code: 'C-003', cita: '07:10', llega: '06:55' },
    ]);
    expect(order(q)).toEqual(['C-002', 'C-003', 'C-001']);
  });

  it('el tardío va detrás de todos los a tiempo, también de los admitidos después', () => {
    const q = arrive([
      { code: 'C-001', cita: '07:00', llega: '07:30' },
      { code: 'C-002', cita: '07:50', llega: '07:40' },
    ]);
    expect(missedAppointment(q[0])).toBe(true);
    expect(order(q)).toEqual(['C-002', 'C-001']);
  });

  it('tarde: detrás del último tardío que espera; entre tardíos, por admisión', () => {
    const q = arrive([
      { code: 'C-001', cita: '07:00', llega: '08:00' },
      { code: 'C-002', cita: '07:30', llega: '07:45' },
    ]);
    expect(q[1].queueKey!.getTime()).toBe(at('08:00').getTime() + 2);
    expect(order(q)).toEqual(['C-001', 'C-002']);
  });

  it('tarde y sin nadie esperando: un instante después de su llegada', () => {
    const [t] = arrive([{ code: 'C-001', cita: '07:00', llega: '07:20' }]);
    expect(t.queueKey!.getTime()).toBe(at('07:20').getTime() + 1);
  });

  it('sin cita no hay clave; los viejos sin clave no son tardíos', () => {
    expect(
      queueKeyOnArrival({
        appointmentAt: null,
        arrivedAt: at('07:00'),
        waiting: [],
      }),
    ).toBeNull();
    expect(
      missedAppointment({ queueKey: null, appointmentAt: at('07:00') }),
    ).toBe(false);
  });

  it('a igual clave, por código numérico (estable, también > 999)', () => {
    const spot = (code: string) => ({
      code,
      arrivedAt: at('07:00'),
      queueKey: at('07:00'),
      appointmentAt: at('07:00'),
    });
    expect(order([spot('C-1000'), spot('C-999'), spot('C-002')])).toEqual([
      'C-002',
      'C-999',
      'C-1000',
    ]);
  });

  it('cuántos van antes', () => {
    const q = arrive([
      { code: 'C-001', cita: '07:20', llega: '06:30' },
      { code: 'C-002', cita: '07:00', llega: '06:50' },
      { code: 'C-003', cita: '07:00', llega: '07:30' },
    ]);
    expect(q.map((t) => ahead(q, t))).toEqual([1, 0, 2]);
  });

  it('código: el mayor del prefijo + 1, tres cifras, sin mirar otros prefijos', () => {
    expect(nextCode('C', [])).toBe('C-001');
    expect(nextCode('C', ['C-001', 'C-007', 'O-020', 'CX-050'])).toBe('C-008');
    expect(nextCode('C', ['C-999'])).toBe('C-1000');
  });

  it('turno vigente: el más reciente no cancelado; si todos, el más reciente', () => {
    const t = (id: string, appointmentId: string, status: TicketStatus) => ({
      id,
      appointmentId,
      status,
    });
    const current = currentTicketOf([
      t('nuevo', 'a', TicketStatus.CANCELLED),
      t('viejo', 'a', TicketStatus.ABSENT),
      t('x2', 'b', TicketStatus.CANCELLED),
      t('x1', 'b', TicketStatus.CANCELLED),
    ]);
    expect(current.get('a')?.id).toBe('viejo');
    expect(current.get('b')?.id).toBe('x2');
  });
});
