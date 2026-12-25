import { eventForPerson } from '../../realtime/interfaces/realtime-event';
import type { SupportTicket } from '../entities/support-ticket.entity';
import { SupportStatus } from '../interfaces/support-status';
import { SupportTopic } from '../interfaces/support-topic';
import { colombianHolidays, easterSunday } from './colombian-holidays';
import {
  cleanFileName,
  nextPreview,
  previewOf,
  supportFileTypeOf,
} from './support-files';
import { supportSchedule } from './support-hours';
import { stateOf, ticketView } from './support-view';
import { ticketNotice } from './ticket-notice';

/** Hora de Colombia (UTC-5 todo el año). */
const bogota = (date: string, time: string) =>
  new Date(`${date}T${time}:00-05:00`);
const at = (date: string, time: string) => bogota(date, time).toISOString();

const bytes = (...values: number[]) =>
  new Uint8Array([...values, ...Array<number>(32).fill(1)]);
const box = (brand: string) =>
  new Uint8Array(Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0${brand}`));

const TICKET = {
  id: 't1',
  number: 27,
  businessId: 'b1',
  business: { name: 'Hospital San Rafael', city: 'Chinú', department: null },
  userId: 'u1',
  professionalId: null,
  requesterName: 'Ana Pérez',
  requesterRole: 'PORTER',
  topic: SupportTopic.SCREEN,
  status: SupportStatus.OPEN,
  isPriority: false,
  unreadBySupport: 2,
  unreadByRequester: 1,
  lastText: 'El televisor quedó en negro',
  lastFromSupport: false,
  lastMessageAt: new Date('2026-12-24T15:00:00Z'),
  createdAt: new Date('2026-12-24T15:00:00Z'),
  closedAt: null,
} as unknown as SupportTicket;

describe('festivos de Colombia', () => {
  it('los de 2026 y 2027', () => {
    expect(easterSunday(2026)).toBe('2026-04-05');
    expect([...colombianHolidays(2026)].sort()).toEqual([
      '2026-01-01',
      '2026-01-12',
      '2026-03-23',
      '2026-04-02',
      '2026-04-03',
      '2026-05-01',
      '2026-05-18',
      '2026-06-08',
      '2026-06-15',
      '2026-06-29',
      '2026-07-20',
      '2026-08-07',
      '2026-08-17',
      '2026-10-12',
      '2026-11-02',
      '2026-11-16',
      '2026-12-08',
      '2026-12-25',
    ]);
    expect(easterSunday(2027)).toBe('2027-03-28');
    expect(colombianHolidays(2027).has('2027-05-10')).toBe(true);
  });
});

describe('horario del soporte (SPEC-55)', () => {
  it('atiende de 8 a 12 y de 2 a 6', () => {
    const morning = supportSchedule(bogota('2026-12-23', '08:00'));
    expect(morning.attending).toBe(true);
    expect(morning.until).toBe(at('2026-12-23', '12:00'));
    const afternoon = supportSchedule(bogota('2026-12-23', '17:59'));
    expect(afternoon.attending).toBe(true);
    expect(afternoon.until).toBe(at('2026-12-23', '18:00'));
  });

  it.each([
    ['al mediodía en punto', '2026-12-23', '12:00', '2026-12-23', '14:00'],
    ['temprano', '2026-12-23', '06:30', '2026-12-23', '08:00'],
    ['al cerrar la tarde', '2026-12-23', '18:00', '2026-12-24', '08:00'],
    ['el viernes en la noche', '2026-12-18', '19:00', '2026-12-21', '08:00'],
    ['el domingo', '2026-12-20', '10:00', '2026-12-21', '08:00'],
    ['víspera de un festivo', '2026-12-24', '18:30', '2026-12-28', '08:00'],
  ])('%s dice cuándo vuelve', (_name, date, time, nextDate, nextTime) => {
    const schedule = supportSchedule(bogota(date, time));
    expect(schedule).toMatchObject({
      attending: false,
      until: null,
      opensAt: at(nextDate, nextTime),
      holiday: false,
    });
  });

  it('un festivo entre semana no se atiende y lo dice', () => {
    expect(supportSchedule(bogota('2026-12-25', '10:00'))).toMatchObject({
      attending: false,
      holiday: true,
      opensAt: at('2026-12-28', '08:00'),
    });
  });
});

describe('estado de un ticket', () => {
  it('entre jornadas descansa, salvo con prioridad', () => {
    expect(stateOf(TICKET, true)).toBe('open');
    expect(stateOf(TICKET, false)).toBe('paused');
    expect(stateOf({ ...TICKET, isPriority: true }, false)).toBe('open');
    expect(stateOf({ ...TICKET, status: SupportStatus.CLOSED }, true)).toBe(
      'closed',
    );
  });

  it('cada quien ve sus mensajes sin leer', () => {
    expect(ticketView(TICKET, true, 'support').unread).toBe(2);
    expect(ticketView(TICKET, true, 'requester').unread).toBe(1);
    const admin = ticketView(TICKET, true, 'admin');
    expect(admin).toMatchObject({ unread: 0, mine: false });
  });
});

describe('archivos del soporte', () => {
  it('el tipo sale de los bytes', () => {
    expect(
      supportFileTypeOf(bytes(0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa), 'x')
        ?.mime,
    ).toBe('image/png');
    expect(supportFileTypeOf(box('isom'), 'v.mp4')?.kind).toBe('video');
    expect(supportFileTypeOf(box('heic'), 'IMG.HEIC')).toEqual({
      kind: 'document',
      mime: 'image/heic',
    });
    expect(supportFileTypeOf(bytes(0x25, 0x50, 0x44, 0x46, 0x2d), 'a')).toEqual(
      { kind: 'document', mime: 'application/pdf' },
    );
  });

  it('rechaza lo que se puede ejecutar o abrir como página', () => {
    const html = new Uint8Array(Buffer.from('<html><script>'));
    expect(supportFileTypeOf(html, 'pagina.html')).toBeNull();
    expect(supportFileTypeOf(html, 'foto.svg')).toBeNull();
    expect(supportFileTypeOf(bytes(0x4d, 0x5a), 'foto.png')).toBeNull();
    expect(
      supportFileTypeOf(bytes(0x50, 0x4b, 0x03, 0x04), 'cosas.zip'),
    ).toBeNull();
    // Un texto nunca se entrega como página, diga lo que diga por dentro.
    expect(supportFileTypeOf(html, 'nota.txt')?.mime).toBe(
      'text/plain; charset=utf-8',
    );
  });

  it('limpia el nombre y resume el mensaje', () => {
    expect(cleanFileName('C:\\fotos\\pantalla "1".png')).toBe('pantalla 1.png');
    expect(cleanFileName('')).toBe('archivo');
    expect(cleanFileName(`${'a'.repeat(200)}.png`)).toHaveLength(120);
    expect(previewOf('', 'image')).toBe('Foto');
    expect(previewOf('uno\n\ndos', 'image')).toBe('uno dos');
  });

  it('las fotos que acompañan un texto no lo tapan en la lista', () => {
    const sent = new Date('2026-12-24T15:00:00Z');
    const soon = new Date('2026-12-24T15:00:20Z');
    const later = new Date('2026-12-24T15:30:00Z');
    const mine = { text: 'No se oye', fromSameSide: true, at: sent };
    expect(nextPreview('', 'video', mine, soon)).toBe('No se oye');
    expect(nextPreview('Ya se oye', null, mine, soon)).toBe('Ya se oye');
    expect(nextPreview('', 'image', mine, later)).toBe('Foto');
    expect(
      nextPreview('', 'image', { ...mine, fromSameSide: false }, soon),
    ).toBe('Foto');
  });
});

describe('a quién le llega', () => {
  const event = {
    type: 'support.changed',
    ticketId: 't1',
    change: 'answered',
    userId: 'u1',
    professionalId: null,
  } as const;

  it('a quien lo abrió y al administrador; a nadie más', () => {
    expect(eventForPerson(event, { userId: 'u1' })).toBe(event);
    expect(eventForPerson(event, { userId: 'u2' })).toBeNull();
    expect(eventForPerson(event, { userId: 'u2', seesAll: true })).toBe(event);
    // Sin médico en el ticket no puede coincidir con ninguno.
    expect(eventForPerson(event, { professionalId: 'p1' })).toBeNull();
    const other = { type: 'board.changed' } as const;
    expect(eventForPerson(other, { userId: 'u2' })).toBe(other);
  });

  it('el celular dice quién, de dónde y de qué trata, sin lo que escribió', () => {
    const notice = ticketNotice(TICKET, true, true);
    expect(notice.title).toBe('Ticket nuevo #27: Televisores y pantalla');
    expect(notice.body).toBe('Ana Pérez (Portero)\nHospital San Rafael, Chinú');
    expect(JSON.stringify(notice)).not.toContain('negro');
    expect(notice.silent).toBe(false);
    expect(ticketNotice(TICKET, false, false).silent).toBe(true);
  });
});
