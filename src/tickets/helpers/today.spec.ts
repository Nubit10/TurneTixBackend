import { TicketStatus } from '../interfaces/ticket-status';
import { toTodayRow } from './today';

const ticket = {
  id: 't1',
  status: TicketStatus.WAITING,
  serviceId: 's1',
  professionalId: null,
  officeId: null,
  arrivedAt: new Date('2026-12-22T13:00:00Z'),
  firstCalledAt: null,
  patientName: ' Ana Pérez ',
};

describe('turnos de hoy (SPEC-45)', () => {
  it('trae solo lo que usa la pantalla, sin documento', () => {
    const extra = { ...ticket, appointment: { patientDocument: '123' } };
    expect(toTodayRow(extra)).toEqual({
      ticketId: 't1',
      status: 'WAITING',
      serviceId: 's1',
      professionalId: null,
      officeId: null,
      arrivedAt: '2026-12-22T13:00:00.000Z',
      firstCalledAt: null,
      patient: 'Ana Pérez',
    });
  });

  it('con su primer llamado, y sin nombre lo dice', () => {
    const firstCalledAt = new Date('2026-12-22T13:05:00Z');
    expect(
      toTodayRow({ ...ticket, firstCalledAt, patientName: null }),
    ).toMatchObject({
      firstCalledAt: '2026-12-22T13:05:00.000Z',
      patient: 'Sin nombre',
    });
  });
});
