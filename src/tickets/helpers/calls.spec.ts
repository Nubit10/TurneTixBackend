import { BadRequestException, ConflictException } from '@nestjs/common';
import { TicketStatus } from '../interfaces/ticket-status';
import {
  callConfirmation,
  canRecall,
  CLOSED_BY_END_OF_DAY,
  closeData,
  correctionData,
  decideClose,
  decideCloseConfirmation,
  decideRecall,
  decideRepeat,
  recallData,
  recallEndedAt,
  skipped,
} from './calls';

const TODAY = '2026-12-09';

const ticket = (over: Partial<Parameters<typeof decideClose>[0]> = {}) => ({
  code: 'C-007',
  status: TicketStatus.CALLED,
  date: TODAY,
  autoClosed: false,
  closedBy: null,
  timesCalled: 1,
  ...over,
});

const window = { today: TODAY, now: '10:00', closing: '12:30' };

describe('decideClose', () => {
  it('cierra un abierto', () => {
    expect(decideClose(ticket(), TicketStatus.ATTENDED, TODAY)).toBe('apply');
  });
  it('corrige un automático, sea cual sea el pedido', () => {
    const auto = ticket({ status: TicketStatus.ATTENDED, autoClosed: true });
    expect(decideClose(auto, TicketStatus.ATTENDED, TODAY)).toBe('correct');
    expect(decideClose(auto, TicketStatus.ABSENT, TODAY)).toBe('correct');
  });
  it('ya aplicada si está como se pide', () => {
    const done = ticket({ status: TicketStatus.ABSENT });
    expect(decideClose(done, TicketStatus.ABSENT, TODAY)).toBe('already');
  });
  it('409 si se cerró a mano en otro estado', () => {
    const done = ticket({ status: TicketStatus.ATTENDED });
    expect(() => decideClose(done, TicketStatus.ABSENT, TODAY)).toThrow(
      'ya se cerró como atendido; no se puede marcar como ausente',
    );
  });
  it('400 en espera y de un día anterior', () => {
    expect(() =>
      decideClose(
        ticket({ status: TicketStatus.WAITING }),
        TicketStatus.ABSENT,
        TODAY,
      ),
    ).toThrow('todavía no ha sido llamado');
    expect(() =>
      decideClose(ticket({ date: '2026-12-08' }), TicketStatus.ABSENT, TODAY),
    ).toThrow(BadRequestException);
  });
});

describe('decideRepeat', () => {
  it('repite un abierto; con el conteo viejo, ya aplicada', () => {
    expect(decideRepeat(ticket(), 1, TODAY)).toBe('apply');
    expect(decideRepeat(ticket({ timesCalled: 2 }), 1, TODAY)).toBe('already');
    expect(decideRepeat(ticket(), undefined, TODAY)).toBe('apply');
  });
  it('409 si ya se cerró', () => {
    expect(() =>
      decideRepeat(ticket({ status: TicketStatus.ABSENT }), 1, TODAY),
    ).toThrow(ConflictException);
  });
});

describe('volver a llamar', () => {
  it('recupera ausentes y atendidos (automáticos o a mano)', () => {
    for (const t of [
      ticket({ status: TicketStatus.ABSENT }),
      ticket({ status: TicketStatus.ATTENDED, autoClosed: true }),
      ticket({ status: TicketStatus.ATTENDED }),
    ]) {
      expect(decideRecall(t, window)).toBe('apply');
      expect(canRecall(t, window)).toBe(true);
    }
  });
  it('ya abierto: ya aplicada; en espera: 400', () => {
    expect(decideRecall(ticket(), window)).toBe('already');
    expect(() =>
      decideRecall(ticket({ status: TicketStatus.WAITING }), window),
    ).toThrow('sigue en la fila de espera');
  });
  it('solo hasta el minuto del cierre, inclusive', () => {
    const absent = ticket({ status: TicketStatus.ABSENT });
    expect(decideRecall(absent, { ...window, now: '12:30' })).toBe('apply');
    expect(() => decideRecall(absent, { ...window, now: '12:31' })).toThrow(
      'terminó a las 12:30',
    );
    expect(recallEndedAt(absent, { ...window, now: '12:31' })).toBe('12:30');
    expect(recallEndedAt(absent, window)).toBeNull();
  });
  it('solo de hoy', () => {
    expect(() =>
      decideRecall(
        ticket({ status: TicketStatus.ABSENT, date: '2026-12-08' }),
        window,
      ),
    ).toThrow('de hoy');
  });
  it('reabre sin tocar el primer llamado y guarda el cierre anterior', () => {
    const first = new Date('2026-12-09T13:00:00Z');
    const closedAt = new Date('2026-12-09T13:10:00Z');
    const at = new Date('2026-12-09T14:00:00Z');
    const data = recallData(
      {
        status: TicketStatus.ATTENDED,
        autoClosed: true,
        timesCalled: 1,
        closedBy: null,
        closedAt,
        firstCalledAt: first,
      },
      { officeId: 'o', calledBy: 'p', at },
    );
    expect(data).toMatchObject({
      status: TicketStatus.CALLED,
      firstCalledAt: first,
      calledAt: at,
      timesCalled: 2,
      closedAt: null,
      autoClosed: false,
      recallOrigin: 'AUTO_CLOSED',
      previousClosedAt: closedAt,
      recalledAt: at,
    });
  });
});

describe('confirmar un sin confirmar', () => {
  it('corrige solo el automático', () => {
    const auto = ticket({ status: TicketStatus.ATTENDED, autoClosed: true });
    expect(decideCloseConfirmation(auto, TicketStatus.ABSENT, TODAY)).toBe(
      'correct',
    );
    expect(
      decideCloseConfirmation(
        ticket({ status: TicketStatus.ABSENT }),
        TicketStatus.ABSENT,
        TODAY,
      ),
    ).toBe('already');
    expect(() =>
      decideCloseConfirmation(ticket(), TicketStatus.ABSENT, TODAY),
    ).toThrow('ya no está pendiente de confirmar');
  });
  it('el de fin de jornada también es automático', () => {
    const auto = ticket({
      status: TicketStatus.ATTENDED,
      autoClosed: true,
      closedBy: CLOSED_BY_END_OF_DAY,
    });
    expect(() => decideClose(auto, TicketStatus.ABSENT, TODAY)).not.toThrow();
  });
  it('la corrección a ausente quita la hora de atención y no toca closedAt', () => {
    expect(correctionData(TicketStatus.ABSENT, 'p')).toEqual({
      status: TicketStatus.ABSENT,
      closedBy: 'p',
      autoClosed: false,
      servedAt: null,
    });
    const at = new Date();
    expect(closeData(TicketStatus.ATTENDED, null, true, at)).toMatchObject({
      servedAt: at,
      autoClosed: true,
    });
  });
});

describe('llamar fuera de orden', () => {
  const at = (h: string) => new Date(`2026-12-09T${h}:00Z`);
  const spot = (id: string, appt: string, key: string) => ({
    id,
    code: id,
    patientName: null,
    arrivedAt: at(key),
    queueKey: at(key),
    appointmentAt: at(appt),
  });

  it('cuenta a cuántos se salta', () => {
    expect(skipped([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'c')).toBe(2);
    expect(skipped([{ id: 'a' }], 'z')).toBe(0);
  });

  it('pregunta antes de la hora de la cita, con las citas anteriores sin llegar', () => {
    const t = spot('b', '15:00', '15:00');
    const c = callConfirmation({
      ticket: t,
      queue: [t],
      scheduledToday: [at('14:00'), at('14:30'), at('16:00')],
      now: at('14:45'),
      appointmentTime: '10:00',
    });
    expect(c).toMatchObject({
      beforeTime: true,
      appointmentsBefore: 2,
      late: false,
    });
    expect(
      callConfirmation({
        ticket: t,
        queue: [t],
        scheduledToday: [],
        now: at('14:45'),
        confirmedFor: 'b',
        appointmentTime: '10:00',
      }),
    ).toBeNull();
  });

  it('pregunta por el tardío solo si hay puntuales esperando', () => {
    const late = spot('l', '13:00', '13:30');
    const onTime = spot('o', '14:00', '14:00');
    const now = at('14:10');
    expect(
      callConfirmation({
        ticket: late,
        queue: [onTime, late],
        scheduledToday: [],
        now,
        appointmentTime: '08:00',
      }),
    ).toMatchObject({ late: true, onTimeAhead: 1 });
    expect(
      callConfirmation({
        ticket: late,
        queue: [late],
        scheduledToday: [],
        now,
        appointmentTime: '08:00',
      }),
    ).toBeNull();
  });
});
