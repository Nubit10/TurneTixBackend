import { TicketStatus } from '../../tickets/interfaces/ticket-status';
import {
  byProfessional,
  documentOf,
  NO_PROFESSIONAL,
  summarize,
  type TicketGroup,
} from './report';

const group = (over: Partial<TicketGroup>): TicketGroup => ({
  professionalId: 'A',
  serviceId: 'S1',
  status: TicketStatus.ATTENDED,
  count: 1,
  called: 0,
  waitSeconds: 0,
  ...over,
});

describe('reportes (SPEC-27)', () => {
  it('cuenta por estado y promedia la espera contra el primer llamado', () => {
    const summary = summarize([
      group({ count: 3, called: 3, waitSeconds: 3 * 600 }),
      group({
        status: TicketStatus.ABSENT,
        count: 1,
        called: 1,
        waitSeconds: 1200,
      }),
      group({ status: TicketStatus.WAITING, count: 2 }),
    ]);
    expect(summary).toMatchObject({
      total: 6,
      attended: 3,
      absent: 1,
      averageWaitMin: 13,
    });
    expect(summary.byStatus[TicketStatus.WAITING]).toBe(2);
    expect(summary.byStatus[TicketStatus.CANCELLED]).toBe(0);
  });

  it('sin llamados no hay espera promedio (null, no 0)', () => {
    expect(
      summarize([group({ status: TicketStatus.WAITING })]).averageWaitMin,
    ).toBeNull();
    expect(summarize([]).total).toBe(0);
  });

  it('por profesional: misma regla, orden por total y sin médico al final', () => {
    const rows = byProfessional(
      [
        group({ professionalId: 'B', count: 1 }),
        group({ professionalId: 'A', count: 2, called: 2, waitSeconds: 240 }),
        group({
          professionalId: 'A',
          serviceId: 'S2',
          status: TicketStatus.CANCELLED,
        }),
        group({ professionalId: 'A', status: TicketStatus.CALLED }),
        group({ professionalId: null, count: 9 }),
      ],
      {
        professionals: new Map([
          ['A', 'Ana'],
          ['B', 'Beto'],
        ]),
        services: new Map([
          ['S1', 'Consulta'],
          ['S2', 'Odontología'],
        ]),
      },
    );
    expect(rows.map((r) => r.name)).toEqual(['Ana', 'Beto', NO_PROFESSIONAL]);
    expect(rows[0]).toMatchObject({
      service: 'Consulta, Odontología',
      total: 4,
      attended: 2,
      cancelled: 1,
      pending: 1,
      attendedPercent: 50,
      averageWaitMin: 2,
    });
  });

  it('documento con su tipo, o raya sin cita', () => {
    expect(documentOf({ documentType: 'CC', patientDocument: '123' })).toBe(
      'CC 123',
    );
    expect(documentOf({ documentType: null, patientDocument: '123' })).toBe(
      '123',
    );
    expect(documentOf(null)).toBe('—');
  });
});
