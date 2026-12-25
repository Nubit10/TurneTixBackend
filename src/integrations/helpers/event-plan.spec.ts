import { planEvents } from './event-plan';
import { isPrivateIp } from '../../common/helpers/private-network';
import { webhookUrlShapeProblem } from './webhook-url';
import { signatureHeader, verifySignature } from './signature';
import { hashKey, isWellFormedKey, newApiKey } from './api-key';
import { EVENT_ID, ulid } from './ulid';

const appt = (status: string, extra: Record<string, unknown> = {}) => ({
  status,
  startsAt: '2026-12-10T14:00:00+00:00',
  date: '2026-12-10',
  professionalId: 'p1',
  serviceId: 's1',
  ...extra,
});

describe('planEvents', () => {
  it('cita nueva, cancelada, llegada, reactivada', () => {
    const t = (op: string, b: unknown, a: unknown) =>
      planEvents({
        source: 'appointments',
        op,
        before: b as never,
        after: a as never,
      }).map((e) => e.type);
    expect(t('INSERT', null, appt('SCHEDULED'))).toEqual([
      'appointment.created',
    ]);
    expect(t('INSERT', null, appt('CANCELLED'))).toEqual([]);
    expect(t('UPDATE', appt('SCHEDULED'), appt('CANCELLED'))).toEqual([
      'appointment.cancelled',
    ]);
    expect(t('UPDATE', appt('SCHEDULED'), appt('ARRIVED'))).toEqual([
      'appointment.arrived',
    ]);
    expect(t('UPDATE', appt('CANCELLED'), appt('SCHEDULED'))).toEqual([
      'appointment.created',
    ]);
    expect(t('UPDATE', appt('ARRIVED'), appt('ATTENDED'))).toEqual([]);
  });
  it('cita movida dice qué cambió; mismo instante con otro formato no cuenta', () => {
    const moved = planEvents({
      source: 'appointments',
      op: 'UPDATE',
      before: appt('SCHEDULED'),
      after: appt('SCHEDULED', {
        startsAt: '2026-12-10T15:00:00+00:00',
        professionalId: 'p2',
      }),
    });
    expect(moved).toEqual([
      { type: 'appointment.updated', changes: ['time', 'professional'] },
    ]);
    expect(
      planEvents({
        source: 'appointments',
        op: 'UPDATE',
        before: appt('SCHEDULED'),
        after: appt('SCHEDULED', {
          startsAt: '2026-12-10T14:00:00.000Z',
          patientName: 'x',
        }),
      }),
    ).toEqual([]);
  });
  it('turnos: creado, llamado, repetido, cerrado', () => {
    const t = (op: string, b: unknown, a: unknown) =>
      planEvents({
        source: 'tickets',
        op,
        before: b as never,
        after: a as never,
      }).map((e) => e.type);
    expect(t('INSERT', null, { status: 'WAITING' })).toEqual([
      'ticket.created',
    ]);
    expect(
      t('UPDATE', { status: 'WAITING' }, { status: 'CALLED', timesCalled: 1 }),
    ).toEqual(['ticket.called']);
    expect(
      t(
        'UPDATE',
        { status: 'CALLED', timesCalled: 1 },
        { status: 'CALLED', timesCalled: 2 },
      ),
    ).toEqual(['ticket.called']);
    expect(
      t(
        'UPDATE',
        { status: 'CALLED', timesCalled: 2 },
        { status: 'CALLED', timesCalled: 2 },
      ),
    ).toEqual([]);
    expect(t('UPDATE', { status: 'CALLED' }, { status: 'ATTENDED' })).toEqual([
      'ticket.attended',
    ]);
    expect(t('UPDATE', { status: 'CALLED' }, { status: 'ABSENT' })).toEqual([
      'ticket.absent',
    ]);
    expect(t('UPDATE', { status: 'WAITING' }, { status: 'CANCELLED' })).toEqual(
      ['ticket.cancelled'],
    );
  });
});

describe('webhook-url', () => {
  it('IP privadas', () => {
    for (const ip of [
      '10.0.0.1',
      '127.0.0.1',
      '192.168.1.5',
      '172.20.0.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.1.1.1',
    ])
      expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '200.1.2.3', '2800:1::1'])
      expect(isPrivateIp(ip)).toBe(false);
  });
  it('forma', () => {
    expect(webhookUrlShapeProblem('https://a.co/x', false)).toBeNull();
    expect(webhookUrlShapeProblem('http://a.co/x', false)).not.toBeNull();
    expect(webhookUrlShapeProblem('http://a.co/x', true)).toBeNull();
    expect(webhookUrlShapeProblem('https://u:p@a.co', false)).not.toBeNull();
    expect(webhookUrlShapeProblem('nada', false)).not.toBeNull();
  });
});

describe('firma, llaves e ids', () => {
  it('firma y verifica; rechaza cuerpo cambiado y reloj viejo', () => {
    const now = Date.now();
    const h = signatureHeader('whsec_x', '{"a":1}', now);
    expect(verifySignature('whsec_x', h, '{"a":1}', now)).toBe(true);
    expect(verifySignature('whsec_x', h, '{"a":2}', now)).toBe(false);
    expect(verifySignature('whsec_y', h, '{"a":1}', now)).toBe(false);
    expect(verifySignature('whsec_x', h, '{"a":1}', now + 301_000)).toBe(false);
    expect(verifySignature('whsec_x', undefined, '{}', now)).toBe(false);
  });
  it('llave con formato y hash', () => {
    const { key, prefix, hash } = newApiKey();
    expect(isWellFormedKey(key)).toBe(true);
    expect(key.startsWith(prefix)).toBe(true);
    expect(hashKey(key)).toBe(hash);
    expect(isWellFormedKey('dtk_live_x')).toBe(false);
  });
  it('ULID ordenables aun en el mismo milisegundo', () => {
    const ids = Array.from({ length: 50 }, () => ulid(1765377125000));
    expect(ids.every((id) => EVENT_ID.test(id))).toBe(true);
    expect([...ids].sort()).toEqual(ids);
    expect(ulid(1765377125001) > ids[49]).toBe(true);
  });
});
