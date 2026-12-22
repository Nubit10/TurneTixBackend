import type { BoardColumn } from '../../board/helpers/board-columns';
import type {
  RealtimeEvent,
  Slot,
} from '../../realtime/interfaces/realtime-event';
import { ScreenShow } from '../../screens/interfaces/screen-show';
import {
  checkShow,
  nameKeyOf,
  NO_OFFICES,
  officesByScreen,
  OFFICES_ONLY_WHEN_CHOSEN,
  addsWhatItLacks,
  showsNothing,
  uncoveredOffices,
  UNKNOWN_OFFICE,
} from './coverage';
import {
  columnsForScreen,
  eventForScreen,
  NO_FILTER,
  type ScreenFilter,
  slotsForScreen,
} from './screen-filter';
import {
  cleanPresentation,
  presentationProblem,
  storedPresentation,
} from './presentation';

describe('qué muestra (SPEC-38)', () => {
  const known = new Set(['O1', 'O2']);

  it('consultorios solo con "Elegir", al menos uno y del negocio', () => {
    expect(checkShow(ScreenShow.ROOM, undefined, known)).toEqual({
      show: ScreenShow.ROOM,
      officeIds: [],
    });
    expect(checkShow(ScreenShow.ALL, ['O1'], known)).toEqual({
      problem: OFFICES_ONLY_WHEN_CHOSEN,
    });
    expect(checkShow(ScreenShow.OFFICES, [], known)).toEqual({
      problem: NO_OFFICES,
    });
    expect(checkShow(ScreenShow.OFFICES, ['O1', 'O9'], known)).toEqual({
      problem: UNKNOWN_OFFICE,
    });
    expect(checkShow(ScreenShow.OFFICES, ['O1', 'O1', 'O2'], known)).toEqual({
      show: ScreenShow.OFFICES,
      officeIds: ['O1', 'O2'],
    });
  });

  it('el nombre se compara sin mayúsculas ni espacios de más', () => {
    expect(nameKeyOf('  TV   Entrada ')).toBe('tv entrada');
  });

  it('SPEC-41: consultorios, admisiones o las dos; nunca ninguna', () => {
    // SPEC-44: lo que no tiene no se le agrega; quitar y cambiar sí se puede.
    const tv = (show: ScreenShow, showAdmissions: boolean) => ({
      show,
      showAdmissions,
    });
    const { NONE, ROOM, OFFICES, ALL } = ScreenShow;
    expect(addsWhatItLacks(tv(NONE, true), tv(ROOM, true))).toMatch(
      /solo de admisiones/,
    );
    expect(addsWhatItLacks(tv(ROOM, false), tv(ROOM, true))).toMatch(
      /solo de consultorios/,
    );
    expect(addsWhatItLacks(tv(ROOM, true), tv(NONE, true))).toBeNull();
    expect(addsWhatItLacks(tv(ROOM, true), tv(ALL, false))).toBeNull();
    expect(addsWhatItLacks(tv(OFFICES, false), tv(ROOM, false))).toBeNull();
    expect(showsNothing(ScreenShow.NONE, false)).toBe(true);
    expect(showsNothing(ScreenShow.NONE, true)).toBe(false);
    expect(showsNothing(ScreenShow.ROOM, false)).toBe(false);
    expect(checkShow(ScreenShow.NONE, ['O1'], known)).toEqual({
      problem: OFFICES_ONLY_WHEN_CHOSEN,
    });
  });

  const officesByRoom = new Map([
    ['R1', ['O1', 'O2']],
    ['R2', ['O3']],
  ]);
  const tv = (
    id: string,
    show: ScreenShow,
    roomId = 'R1',
    officeIds: string[] = [],
  ) => ({
    id,
    show,
    roomId,
    officeIds,
  });

  it('su sala, los elegidos; el que muestra todo no filtra', () => {
    const map = officesByScreen(
      [
        tv('A', ScreenShow.ROOM),
        tv('B', ScreenShow.OFFICES, 'R1', ['O3']),
        tv('C', ScreenShow.ALL),
        tv('D', ScreenShow.ROOM, 'R9'),
        tv('E', ScreenShow.NONE),
      ],
      officesByRoom,
    );
    expect([...map.get('A')!]).toEqual(['O1', 'O2']);
    expect([...map.get('B')!]).toEqual(['O3']);
    expect(map.has('C')).toBe(false);
    expect(map.get('D')!.size).toBe(0);
    expect(map.get('E')!.size).toBe(0);
  });

  it('el aviso: consultorios que ningún televisor muestra', () => {
    const offices = [{ id: 'O1' }, { id: 'O2' }, { id: 'O3' }, { id: 'O4' }];
    expect(
      uncoveredOffices(offices, [tv('A', ScreenShow.ROOM)], officesByRoom).map(
        (o) => o.id,
      ),
    ).toEqual(['O3', 'O4']);
    expect(
      uncoveredOffices(
        offices,
        [tv('A', ScreenShow.ROOM), tv('B', ScreenShow.OFFICES, 'R1', ['O4'])],
        officesByRoom,
      ).map((o) => o.id),
    ).toEqual(['O3']);
    expect(
      uncoveredOffices(offices, [tv('C', ScreenShow.ALL)], officesByRoom),
    ).toEqual([]);
  });
});

describe('presentación', () => {
  it('vacía es la general; guarda solo lo que sirve', () => {
    expect(cleanPresentation({})).toBeNull();
    expect(cleanPresentation({ showByOffice: {} })).toBeNull();
    expect(cleanPresentation({ show: 'program' })).toEqual({ show: 'program' });
    expect(
      storedPresentation({
        show: 'nada',
        showByOffice: { O1: 'specialty', O2: 'x' },
      }),
    ).toEqual({
      showByOffice: { O1: 'specialty' },
    });
    expect(storedPresentation('x')).toBeNull();
  });

  it('consultorio ajeno u opción rara: problema', () => {
    const offices = new Set(['O1']);
    expect(
      presentationProblem({ showByOffice: { O9: 'program' } }, offices),
    ).toMatch(/no existe/);
    expect(presentationProblem({ show: 'x' as never }, offices)).toMatch(
      /no existe/,
    );
    expect(
      presentationProblem(
        { show: 'program', showByOffice: { O1: 'service' } },
        offices,
      ),
    ).toBeNull();
  });
});

describe('lo que recibe un televisor', () => {
  const columns: BoardColumn[] = [
    { field: 'patient', title: 'Paciente', active: true },
    { field: 'service', title: 'Servicio', active: true },
  ];
  const slot = (
    officeId: string,
    professionalId: string | null,
    code: string | null = null,
  ) => ({
    officeId,
    serviceId: 'S1',
    professionalId,
    serviceName: 'CE',
    code,
  });
  const filter: ScreenFilter = {
    ...NO_FILTER,
    offices: new Map([['TV-PYM', new Set(['O1'])]]),
    presentation: new Map([['TV-PYM', { show: 'program' as const }]]),
    labels: {
      service: new Map([['S1', 'CE']]),
      program: new Map([['D-PYM', 'PYM']]),
      specialty: new Map(),
    },
    columns,
  };

  it('muestra todo: el mismo arreglo y las mismas columnas', () => {
    const slots = [slot('O1', 'D-PYM'), slot('O2', 'D-OTRO')];
    expect(slotsForScreen(slots, 'TV-SUELTO', filter)).toBe(slots);
    expect(columnsForScreen(columns, 'TV-SUELTO', filter)).toBe(columns);
  });

  it('por consultorio: solo sus casillas (también la libre), con su columna Servicio', () => {
    const slots = [slot('O1', 'D-PYM'), slot('O2', 'D-OTRO'), slot('O1', null)];
    const mine = slotsForScreen(slots, 'TV-PYM', filter);
    expect(
      mine.map((s) => [s.officeId, s.professionalId, s.serviceName]),
    ).toEqual([
      ['O1', 'D-PYM', 'PYM'],
      ['O1', null, 'CE'],
    ]);
    expect(slots[0].serviceName).toBe('CE');
    expect(columnsForScreen(columns, 'TV-PYM', filter)[1].show).toBe('program');
  });

  it('el llamado ajeno no llega; el suyo sí, rotulado; lo demás pasa', () => {
    const called = (s: ReturnType<typeof slot>): RealtimeEvent => ({
      type: 'ticket.called',
      repeated: false,
      slot: { ...s, code: 'A-001' } as unknown as Slot,
    });
    expect(
      eventForScreen(called(slot('O2', 'D-OTRO')), 'TV-PYM', filter),
    ).toBeNull();
    const mine = eventForScreen(called(slot('O1', 'D-PYM')), 'TV-PYM', filter);
    expect(mine && mine.type === 'ticket.called' && mine.slot.serviceName).toBe(
      'PYM',
    );
    const other = called(slot('O2', 'D-OTRO'));
    expect(eventForScreen(other, 'TV-SUELTO', filter)).toBe(other);
    const freed: RealtimeEvent = {
      type: 'office.freed',
      officeId: 'O2',
      seat: 'O2',
    };
    expect(eventForScreen(freed, 'TV-PYM', filter)).toBe(freed);
  });

  it('el médico sigue al consultorio: en otro consultorio, no sale', () => {
    expect(slotsForScreen([slot('O2', 'D-PYM')], 'TV-PYM', filter)).toEqual([]);
  });

  it('la ventanilla de admisión sale solo en los de su sala que muestran admisiones', () => {
    const desk = { ...slot('O7', null), roomId: 'R1' };
    const withRooms: ScreenFilter = {
      ...filter,
      screenRoom: new Map([
        ['TV-PYM', 'R1'],
        ['TV-SUELTO', 'R2'],
        // SPEC-41: de la sala R1, pero sin admisiones.
        ['TV-CONS', null],
      ]),
    };
    expect(slotsForScreen([desk], 'TV-CONS', withRooms)).toEqual([]);
    expect(slotsForScreen([desk], 'TV-PYM', withRooms)).toEqual([desk]);
    expect(slotsForScreen([desk], 'TV-SUELTO', withRooms)).toEqual([]);
  });

  it('D5: el aparato sin voz recibe el llamado sin voz y no la prueba', () => {
    const called = {
      type: 'ticket.called',
      repeated: false,
      slot: { ...slot('O1', 'D-PYM'), ticketId: 't1' },
      voice: { id: 'v1', text: 'Ana Pérez' },
    } as unknown as RealtimeEvent;
    const loud = eventForScreen(called, 'TV-SUELTO', filter, true);
    expect(loud).toBe(called);
    const silent = eventForScreen(called, 'TV-SUELTO', filter, false);
    expect(silent && silent.type === 'ticket.called' && silent.voice).toBe(
      undefined,
    );
    expect(
      silent && silent.type === 'ticket.called' && silent.slot.ticketId,
    ).toBe('t1');
    const test = { type: 'voice.test', voice: {} } as unknown as RealtimeEvent;
    expect(eventForScreen(test, 'TV-SUELTO', filter, false)).toBeNull();
    expect(eventForScreen(test, 'TV-SUELTO', filter, true)).toBe(test);
  });

  it('screen.changed solo llega a los televisores de la lista', () => {
    const changed: RealtimeEvent = {
      type: 'screen.changed',
      screenIds: ['TV-PYM'],
    };
    expect(eventForScreen(changed, 'TV-PYM', filter)).toBe(changed);
    expect(eventForScreen(changed, 'TV-SUELTO', filter)).toBeNull();
  });

  it('SPEC-35: al de publicidad ni casillas, ni llamado, ni prueba de voz', () => {
    const ads: ScreenFilter = { ...filter, adsOnly: new Set(['TV-ADS']) };
    expect(slotsForScreen([slot('O1', 'D-PYM')], 'TV-ADS', ads)).toEqual([]);
    const called: RealtimeEvent = {
      type: 'ticket.called',
      repeated: false,
      slot: { ...slot('O1', 'D-PYM'), code: 'A-001' } as unknown as Slot,
    };
    expect(eventForScreen(called, 'TV-ADS', ads)).toBeNull();
    expect(eventForScreen(called, 'TV-SUELTO', ads)).toBe(called);
    const test = {
      type: 'voice.test',
      voice: {},
    } as unknown as RealtimeEvent;
    expect(eventForScreen(test, 'TV-ADS', ads)).toBeNull();
    const changed: RealtimeEvent = {
      type: 'screen.changed',
      screenIds: ['TV-ADS'],
    };
    expect(eventForScreen(changed, 'TV-ADS', ads)).toBe(changed);
  });
});
