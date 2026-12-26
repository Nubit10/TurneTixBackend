import type {
  RealtimeEvent,
  Slot,
} from '../../realtime/interfaces/realtime-event';
import { nameKeyOf, officesByScreen } from './coverage';
import {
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

describe('qué muestra (SPEC-62)', () => {
  const offices = [
    { id: 'O1', roomId: 'S1' },
    { id: 'V1', roomId: 'S1' },
    { id: 'O2', roomId: 'S2' },
    { id: 'O3', roomId: null },
  ];
  const shown = [
    { screenId: 'A', roomId: 'S1' },
    { screenId: 'B', roomId: 'S1' },
    { screenId: 'B', roomId: 'S2' },
  ];

  it('el nombre se compara sin mayúsculas ni espacios de más', () => {
    expect(nameKeyOf('  TV   Entrada ')).toBe('tv entrada');
  });

  it('cada televisor, todo lo de sus salas; uno sin salas no muestra nada', () => {
    const map = officesByScreen(['A', 'B', 'C'], shown, offices);
    expect([...map.get('A')!]).toEqual(['O1', 'V1']);
    expect([...map.get('B')!]).toEqual(['O1', 'V1', 'O2']);
    expect(map.get('C')!.size).toBe(0);
  });

  it('el que no tiene sala no sale en ninguno', () => {
    const all = [...officesByScreen(['A', 'B'], shown, offices).values()];
    expect(all.some((ids) => ids.has('O3'))).toBe(false);
  });

  it('una sala vacía, o de un televisor que ya no está, no estorba', () => {
    const extra = [
      ...shown,
      { screenId: 'A', roomId: 'S9' },
      { screenId: 'Z', roomId: 'S1' },
    ];
    const map = officesByScreen(['A'], extra, offices);
    expect([...map.keys()]).toEqual(['A']);
    expect(map.get('A')!.size).toBe(2);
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
  };

  it('muestra todo: el mismo arreglo', () => {
    const slots = [slot('O1', 'D-PYM'), slot('O2', 'D-OTRO')];
    expect(slotsForScreen(slots, 'TV-SUELTO', filter)).toBe(slots);
  });

  it('por consultorio: solo sus casillas (también la libre), sin tocarlas', () => {
    const slots = [slot('O1', 'D-PYM'), slot('O2', 'D-OTRO'), slot('O1', null)];
    const mine = slotsForScreen(slots, 'TV-PYM', filter);
    expect(mine).toEqual([slots[0], slots[2]]);
    expect(mine[0]).toBe(slots[0]);
  });

  it('el llamado ajeno no llega; el suyo sí, tal cual; lo demás pasa', () => {
    const called = (s: ReturnType<typeof slot>): RealtimeEvent => ({
      type: 'ticket.called',
      repeated: false,
      slot: { ...s, code: 'A-001' } as unknown as Slot,
    });
    expect(
      eventForScreen(called(slot('O2', 'D-OTRO')), 'TV-PYM', filter),
    ).toBeNull();
    const own = called(slot('O1', 'D-PYM'));
    expect(eventForScreen(own, 'TV-PYM', filter)).toBe(own);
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

  it('la ventanilla sale solo donde se muestra su sala', () => {
    const desk = { ...slot('V1', null), roomId: 'R9' };
    const lists: ScreenFilter = {
      ...filter,
      offices: officesByScreen(
        ['TV-A', 'TV-B', 'TV-VACIO'],
        [
          { screenId: 'TV-A', roomId: 'R9' },
          { screenId: 'TV-B', roomId: 'R1' },
        ],
        [
          { id: 'V1', roomId: 'R9' },
          { id: 'O1', roomId: 'R1' },
        ],
      ),
    };
    expect(slotsForScreen([desk], 'TV-A', lists)).toEqual([desk]);
    expect(slotsForScreen([desk], 'TV-B', lists)).toEqual([]);
    expect(slotsForScreen([desk], 'TV-VACIO', lists)).toEqual([]);
    // Sin ninguna lista leída no se filtra: mejor de más que callar un llamado.
    expect(slotsForScreen([desk], 'TV-A', NO_FILTER)).toEqual([desk]);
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
