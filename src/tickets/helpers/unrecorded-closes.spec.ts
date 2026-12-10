import { TicketStatus } from '../interfaces/ticket-status';
import {
  missesItsClose,
  UnrecordedClose,
  UnrecordedCloses,
} from './unrecorded-closes';

const MIN = 60_000;
const T0 = Date.parse('2026-12-08T15:00:00Z');
const close = (over: Partial<UnrecordedClose> = {}): UnrecordedClose => ({
  ticketId: 't1',
  type: 'attended',
  queuedAt: new Date(T0).toISOString(),
  businessId: 'b1',
  professionalId: 'p1',
  code: 'A-001',
  professional: 'Ana',
  office: 'Consultorio 1',
  day: '2026-12-08',
  ...over,
});

describe('cierres que no llegaron', () => {
  it('solo avisa lo que lleva más de diez minutos', () => {
    const r = new UnrecordedCloses();
    r.note(close(), T0);
    expect(r.notices('b1', '2026-12-08', T0 + 9 * MIN)).toHaveLength(0);
    expect(r.notices('b1', '2026-12-08', T0 + 10 * MIN)).toHaveLength(1);
    expect(r.notices('b2', '2026-12-08', T0 + 10 * MIN)).toHaveLength(0);
  });

  it('un turno se anota una vez; la hora del futuro no se cree', () => {
    const r = new UnrecordedCloses();
    r.note(close({ queuedAt: new Date(T0 + HOUR()).toISOString() }), T0);
    r.note(close({ queuedAt: new Date(T0 - HOUR()).toISOString() }), T0);
    expect(r.notices('b1', '2026-12-08', T0 + 9 * MIN)).toHaveLength(0);
    expect(r.notices('b1', '2026-12-08', T0 + 10 * MIN)).toHaveLength(1);
  });

  it('resolver y descartar lo quitan; descartar solo en su negocio', () => {
    const r = new UnrecordedCloses();
    r.note(close(), T0);
    r.note(close({ ticketId: 't2' }), T0);
    expect(r.dismiss('b2', 't1')).toBe(false);
    expect(r.dismiss('b1', 't1')).toBe(true);
    r.resolve('t2');
    expect(r.notices('b1', '2026-12-08', T0 + 11 * MIN)).toHaveLength(0);
  });

  it('lo de días anteriores se limpia solo', () => {
    const r = new UnrecordedCloses();
    r.note(close(), T0);
    expect(r.notices('b1', '2026-12-09', T0 + 24 * HOUR())).toHaveLength(0);
    expect(r.notices('b1', '2026-12-08', T0 + 11 * MIN)).toHaveLength(0);
  });

  it('cada aviso se audita una sola vez', () => {
    const r = new UnrecordedCloses();
    r.note(close(), T0);
    expect(r.toAudit('b1', '2026-12-08', T0 + 5 * MIN)).toHaveLength(0);
    expect(r.toAudit('b1', '2026-12-08', T0 + 10 * MIN)).toHaveLength(1);
    expect(r.toAudit('b1', '2026-12-08', T0 + 20 * MIN)).toHaveLength(0);
  });

  it('le falta el cierre: llamado, en atención o cerrado solo', () => {
    expect(
      missesItsClose({ status: TicketStatus.CALLED, autoClosed: false }),
    ).toBe(true);
    expect(
      missesItsClose({ status: TicketStatus.IN_SERVICE, autoClosed: false }),
    ).toBe(true);
    expect(
      missesItsClose({ status: TicketStatus.ATTENDED, autoClosed: true }),
    ).toBe(true);
    expect(
      missesItsClose({ status: TicketStatus.ATTENDED, autoClosed: false }),
    ).toBe(false);
    expect(
      missesItsClose({ status: TicketStatus.WAITING, autoClosed: false }),
    ).toBe(false);
    expect(
      missesItsClose({ status: TicketStatus.ABSENT, autoClosed: false }),
    ).toBe(false);
  });
});

function HOUR() {
  return 60 * MIN;
}
