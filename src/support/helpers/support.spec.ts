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
import {
  closedText,
  FIRST_SUPPORT_HOURS,
  hoursText,
  type SupportHoursConfig,
  supportHoursProblem,
  supportSchedule as scheduleOf,
  type SupportSpecialDay,
  tidySupportHours,
} from './support-hours';
import { dayGreeting, greetingText, isNewDay } from './support-greeting';
import { stateOf, ticketView } from './support-view';
import { ticketNotice } from './ticket-notice';

/** Hora de Colombia (UTC-5 todo el año). */
const bogota = (date: string, time: string) =>
  new Date(`${date}T${time}:00-05:00`);
const at = (date: string, time: string) => bogota(date, time).toISOString();

/** Con el horario de partida, salvo que la prueba diga otro. */
const supportSchedule = (
  now: Date,
  changes: Partial<SupportHoursConfig> = {},
) => scheduleOf({ ...FIRST_SUPPORT_HOURS, ...changes }, now);
const closed = (
  from: string,
  to = from,
  note = '',
  shifts: SupportSpecialDay['shifts'] = [],
): SupportSpecialDay => ({ from, to, note, shifts });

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

/** De una institución con varias sedes. */
const FROM_SITE = {
  ...TICKET,
  business: {
    name: 'Sede Principal',
    city: 'Montería',
    department: 'Córdoba',
    organization: { name: 'IPS Salud del Sinú' },
  },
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

describe('horario que fija el dueño (SPEC-58)', () => {
  const until = (to: string) => [
    ...FIRST_SUPPORT_HOURS.week.filter((d) => d.day !== 3),
    { day: 3, shifts: [{ from: '08:00', to }] },
  ];

  it('la hora de cierre es la que él diga', () => {
    const now = bogota('2026-12-23', '19:30');
    expect(supportSchedule(now).attending).toBe(false);
    expect(supportSchedule(now, { week: until('20:00') })).toMatchObject({
      attending: true,
      until: at('2026-12-23', '20:00'),
    });
  });

  it('un cierre de varios días dice el motivo y cuándo se vuelve', () => {
    const specialDays = [closed('2026-12-22', '2026-12-31', 'Vacaciones')];
    expect(
      supportSchedule(bogota('2026-12-23', '10:00'), { specialDays }),
    ).toMatchObject({
      attending: false,
      closure: { note: 'Vacaciones' },
      holiday: false,
      // El 1 de enero es festivo y después viene el fin de semana.
      opensAt: at('2027-01-04', '08:00'),
    });
    expect(
      supportSchedule(bogota('2026-12-23', '10:00'), {
        specialDays: [closed('2026-12-23')],
      }).closure,
    ).toEqual({ note: null });
  });

  it('un día especial con horas manda sobre el festivo y sobre la semana', () => {
    const specialDays = [
      closed('2026-12-25', '2026-12-25', '', [{ from: '09:00', to: '11:00' }]),
    ];
    const open = supportSchedule(bogota('2026-12-25', '10:00'), {
      specialDays,
    });
    expect(open).toMatchObject({ attending: true, holiday: false });
    expect(
      supportSchedule(bogota('2026-12-25', '12:00'), { specialDays }),
    ).toMatchObject({ attending: false, holiday: false, closure: null });
  });

  it('puede atender en festivos', () => {
    expect(
      supportSchedule(bogota('2026-12-25', '10:00'), {
        closedOnHolidays: false,
      }),
    ).toMatchObject({ attending: true, holiday: false });
  });

  it('sin ninguna apertura a la vista no se queda buscando', () => {
    expect(
      supportSchedule(bogota('2026-12-23', '19:00'), { week: [] }).opensAt,
    ).toBeNull();
  });

  it('anuncia el próximo día especial con quince días', () => {
    const specialDays = [closed('2026-12-31', '2026-12-31', 'Fin de año')];
    const upcoming = (date: string, days = specialDays) =>
      supportSchedule(bogota(date, '10:00'), { specialDays: days }).upcoming;
    expect(upcoming('2026-12-23')).toBe(
      'El jueves 31 de diciembre no atendemos (Fin de año).',
    );
    expect(upcoming('2026-12-10')).toBeNull();
    // Ese mismo día ya lo dice el cierre.
    expect(upcoming('2026-12-31')).toBeNull();
    expect(
      upcoming('2026-12-23', [
        closed('2026-12-24', '2026-12-24', '', [
          { from: '08:00', to: '12:00' },
        ]),
      ]),
    ).toBe('El jueves 24 de diciembre atendemos de 8:00 a. m. a 12:00 p. m.');
    expect(upcoming('2026-12-23', [closed('2026-12-28', '2027-01-04')])).toBe(
      'Del 28 de diciembre al 4 de enero no atendemos.',
    );
  });

  it('dice el horario como se lee', () => {
    const text = (week: SupportHoursConfig['week'], closedOnHolidays = true) =>
      hoursText({ ...FIRST_SUPPORT_HOURS, week, closedOnHolidays });
    const shifts = [{ from: '08:00', to: '17:00' }];
    const morning = [{ from: '08:00', to: '12:00' }];
    expect(hoursText(FIRST_SUPPORT_HOURS)).toBe(
      'De lunes a viernes, de 8:00 a. m. a 12:00 p. m. y de 2:00 p. m. a 6:00 p. m., salvo festivos',
    );
    expect(
      text([
        ...[1, 2, 3, 4, 5].map((day) => ({ day, shifts })),
        { day: 6, shifts: morning },
      ]),
    ).toBe(
      'De lunes a viernes, de 8:00 a. m. a 5:00 p. m.; sábado, de 8:00 a. m. a 12:00 p. m., salvo festivos',
    );
    expect(text([1, 3, 5].map((day) => ({ day, shifts })))).toMatch(
      /^Lunes, miércoles y viernes, de/,
    );
    expect(
      text(
        [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, shifts })),
        false,
      ),
    ).toBe('Todos los días, de 8:00 a. m. a 5:00 p. m., también en festivos');
  });

  it('no guarda un horario imposible', () => {
    const problem = (changes: Partial<SupportHoursConfig>) =>
      supportHoursProblem({ ...FIRST_SUPPORT_HOURS, ...changes });
    const monday = (...shifts: SupportSpecialDay['shifts']) => ({
      week: [{ day: 1, shifts }],
    });
    expect(problem({})).toBeNull();
    expect(problem({ week: [] })).toMatch(/al menos un día/);
    expect(problem(monday())).toMatch(/al menos un día/);
    expect(problem(monday({ from: '12:00', to: '08:00' }))).toMatch(
      /del lunes tiene que terminar después/,
    );
    expect(
      problem(
        monday({ from: '11:00', to: '15:00' }, { from: '08:00', to: '12:00' }),
      ),
    ).toBe('Las horas del lunes se cruzan.');
    expect(
      problem({ week: [...FIRST_SUPPORT_HOURS.week, { day: 1, shifts: [] }] }),
    ).toMatch(/repetido/);
    expect(problem({ specialDays: [closed('2026-02-30')] })).toMatch(
      /no existe/,
    );
    expect(
      problem({ specialDays: [closed('2026-12-31', '2026-12-30')] }),
    ).toMatch(/tiene que terminar ese día o después/);
    expect(
      problem({ specialDays: [closed('2026-12-31', '2028-12-31')] }),
    ).toMatch(/hasta 366 días/);
    expect(
      problem({
        specialDays: [closed('2026-12-31'), closed('2026-12-28', '2027-01-04')],
      }),
    ).toBe('El 31 de diciembre ya está en otro día especial.');
  });

  it('guarda en orden y sin lo que ya pasó', () => {
    const tidy = tidySupportHours(
      {
        ...FIRST_SUPPORT_HOURS,
        week: [
          { day: 5, shifts: [] },
          {
            day: 1,
            shifts: [
              { from: '14:00', to: '18:00' },
              { from: '08:00', to: '12:00' },
            ],
          },
        ],
        specialDays: [
          closed('2027-01-02'),
          closed('2026-12-20', '2026-12-23', ' Sigue '),
          closed('2026-12-01'),
        ],
      },
      bogota('2026-12-23', '10:00'),
    );
    expect(tidy.week).toEqual([
      {
        day: 1,
        shifts: [
          { from: '08:00', to: '12:00' },
          { from: '14:00', to: '18:00' },
        ],
      },
    ]);
    expect(tidy.specialDays.map((d) => [d.from, d.note])).toEqual([
      ['2026-12-20', 'Sigue'],
      ['2027-01-02', ''],
    ]);
  });
});

describe('fuera de horario (SPEC-58)', () => {
  it('no se reciben tickets, salvo que el dueño quiera', () => {
    const night = bogota('2026-12-23', '19:00');
    expect(supportSchedule(night).receiving).toBe(false);
    expect(supportSchedule(night, { acceptsOffHours: true })).toMatchObject({
      attending: false,
      receiving: true,
    });
    expect(supportSchedule(bogota('2026-12-23', '10:00')).receiving).toBe(true);
  });

  it('dice cuándo se vuelve', () => {
    const said = (date: string, time: string) => {
      const now = bogota(date, time);
      return closedText(supportSchedule(now), now);
    };
    expect(said('2026-12-23', '12:30')).toBe(
      'No estamos en servicio. Volvemos hoy a las 2:00 p. m.',
    );
    expect(said('2026-12-23', '19:00')).toBe(
      'No estamos en servicio. Volvemos mañana a las 8:00 a. m.',
    );
    expect(said('2026-12-25', '10:00')).toBe(
      'No estamos en servicio. Volvemos el lunes 28 de diciembre a las 8:00 a. m.',
    );
    expect(closedText({ opensAt: null })).toBe(
      'No estamos en servicio por ahora.',
    );
  });
});

describe('saludo automático (SPEC-59)', () => {
  const said = (date: string, time: string) => {
    const now = bogota(date, time);
    return greetingText(supportSchedule(now), now);
  };

  it('saluda según la hora de Colombia', () => {
    const greeting = (time: string) => dayGreeting(bogota('2026-12-23', time));
    expect(greeting('08:00')).toBe('buenos días');
    expect(greeting('11:59')).toBe('buenos días');
    expect(greeting('12:00')).toBe('buenas tardes');
    expect(greeting('18:59')).toBe('buenas tardes');
    expect(greeting('19:00')).toBe('buenas noches');
  });

  it('solo promete una respuesta pronta si se está atendiendo', () => {
    expect(said('2026-12-23', '08:30')).toBe(
      'Hola, buenos días. Gracias por escribirnos. En un momento uno de nuestros ingenieros te responde.',
    );
    expect(said('2026-12-23', '20:00')).toBe(
      'Hola, buenas noches. Gracias por escribirnos. Tu mensaje quedó guardado. No estamos en servicio. Volvemos mañana a las 8:00 a. m.',
    );
  });

  it('una vez al día, con el día de Colombia', () => {
    const now = bogota('2026-12-23', '20:00');
    expect(isNewDay(bogota('2026-12-23', '08:00'), now)).toBe(false);
    expect(isNewDay(bogota('2026-12-22', '23:59'), now)).toBe(true);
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

  it('dice de qué institución es la sede que escribe', () => {
    expect(ticketView(TICKET, true, 'support').business).toMatchObject({
      name: 'Hospital San Rafael',
      institution: 'Hospital San Rafael',
    });
    expect(ticketView(FROM_SITE, true, 'support').business).toMatchObject({
      name: 'Sede Principal',
      institution: 'IPS Salud del Sinú',
    });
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
    expect(ticketNotice(FROM_SITE, true, true).body).toBe(
      'Ana Pérez (Portero)\nIPS Salud del Sinú, Sede Principal, Montería',
    );
    expect(notice.silent).toBe(false);
    expect(ticketNotice(TICKET, false, false).silent).toBe(true);
    const urgent = { ...TICKET, isPriority: true } as SupportTicket;
    expect(ticketNotice(urgent, false, false).silent).toBe(false);
  });
});
