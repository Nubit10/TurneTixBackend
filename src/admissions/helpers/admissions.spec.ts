import type { BoardColumn } from '../../board/helpers/board-columns';
import { buildPhoto, type PhotoInput } from '../../board/helpers/board-photo';
import {
  eventForScreen,
  NO_FILTER,
  type ScreenFilter,
  slotsForScreen,
} from '../../screen-filter/helpers/screen-filter';
import {
  callText,
  defaultVoice,
  deskVoice,
} from '../../settings/helpers/voice';
import {
  deskName,
  deskPositions,
  namePartProblem,
  nextDeskNumber,
  personKey,
  properName,
  splitName,
} from './admission-rules';

const col = (field: BoardColumn['field'], active = true): BoardColumn => ({
  field,
  title: field,
  active,
});

describe('nombre de la persona (regla 7)', () => {
  it('recorta, colapsa espacios y pone mayúscula inicial', () => {
    expect(properName('  juan   CARLOS ')).toBe('Juan Carlos');
    expect(properName('pérez-gómez')).toBe('Pérez-Gómez');
    expect(properName('ñuñez')).toBe('Ñuñez');
  });

  it('obligatorio, 2–40, solo letras', () => {
    expect(namePartProblem('', 'nombre')).toBe('Escribe el nombre.');
    expect(namePartProblem(undefined, 'apellido')).toBe('Escribe el apellido.');
    expect(namePartProblem('J', 'nombre')).toMatch(/al menos 2/);
    expect(namePartProblem('x'.repeat(41), 'nombre')).toMatch(/40/);
    expect(namePartProblem('Juan3', 'nombre')).toBe(
      'El nombre solo puede tener letras.',
    );
    expect(namePartProblem("O'Neil", 'apellido')).toBeNull();
    expect(namePartProblem('María José', 'nombre')).toBeNull();
  });

  it('la misma persona sin tildes ni mayúsculas (regla 9)', () => {
    expect(personKey('José Pérez')).toBe(personKey('jose  perez'));
    expect(personKey('José Pérez')).not.toBe(personKey('José Pérez Gil'));
  });

  it('separa nombre y apellido con el nombre guardado', () => {
    expect(splitName('María José Pérez', 'María José')).toEqual({
      firstName: 'María José',
      lastName: 'Pérez',
    });
    expect(splitName('Juan Pérez', null)).toEqual({
      firstName: 'Juan',
      lastName: 'Pérez',
    });
  });
});

describe('ventanillas', () => {
  it('nombre por defecto y número sugerido', () => {
    expect(deskName('', 3)).toBe('Ventanilla 3');
    expect(deskName('  Caja  rápida ', 3)).toBe('Caja rápida');
    expect(nextDeskNumber([1, 2, 4])).toBe(3);
    expect(nextDeskNumber([])).toBe(1);
  });
});

describe('la fila de cada ventanilla (SPEC-63)', () => {
  const waits = (id: string, deskId: string | null, roomId = 'sala') => ({
    id,
    deskId,
    roomId,
  });

  it('cuenta solo a quienes llamaría esa misma ventanilla', () => {
    const positions = deskPositions([
      waits('ana', 'resultados'),
      waits('luis', 'citas'),
      waits('eva', 'resultados'),
      waits('sin-ventanilla', null),
      waits('raul', 'citas'),
      waits('otra-sala', null, 'sala-2'),
    ]);
    expect(Object.fromEntries(positions)).toEqual({
      ana: 1,
      luis: 1,
      eva: 2,
      'sin-ventanilla': 1,
      // Luis y quien no tiene ventanilla van antes; Ana y Eva, no.
      raul: 3,
      'otra-sala': 1,
    });
  });
});

describe('voz de la ventanilla (regla 18)', () => {
  const said = (phrase: string, hasFunctions: boolean) =>
    callText(
      deskVoice({
        ...defaultVoice(),
        officePhraseByService: { adm: phrase },
      }),
      {
        seat: 'd2',
        officeId: 'd2',
        officeName: 'Ventanilla 2',
        officeNumber: 2,
        serviceId: 'adm',
        serviceName: 'Admisiones',
        placeByName: true,
        hasFunctions,
        professionalName: null,
        ticketId: 't1',
        timesCalled: 1,
        calledAt: null,
        patientName: 'Juan Pérez',
      },
    );

  it('con funciones, la frase de fábrica no dice "admisiones" (SPEC-63)', () => {
    const factory = 'admisiones, ventanilla {number}';
    expect(said(factory, false)).toBe('Juan Pérez, admisiones, ventanilla 2.');
    expect(said(factory, true)).toBe('Juan Pérez, Ventanilla 2.');
    expect(said('pase a la taquilla {number}', true)).toBe(
      'Juan Pérez, pase a la taquilla 2.',
    );
  });

  it('dice siempre el nombre y la ventanilla, aunque las piezas no lo pidan', () => {
    const voice = {
      ...defaultVoice(),
      pieces: ['service' as const],
      officePhraseByService: { adm: 'admisiones, ventanilla {number}' },
    };
    const text = callText(deskVoice(voice), {
      seat: 'd1',
      officeId: 'd1',
      officeName: 'Ventanilla 1',
      officeNumber: 1,
      serviceId: 'adm',
      serviceName: 'Admisiones',
      professionalName: null,
      ticketId: 't1',
      timesCalled: 1,
      calledAt: null,
      patientName: 'Juan Pérez',
      program: null,
      specialty: null,
    });
    expect(text).toBe('Juan Pérez, admisiones, ventanilla 1.');
  });
});

function photo(over: Partial<PhotoInput> = {}): PhotoInput {
  return {
    offices: [
      { id: 'd1', name: 'Ventanilla 1', number: 1, serviceId: 'adm' },
      { id: 'd2', name: 'Ventanilla 2', number: 2, serviceId: 'adm' },
    ],
    serviceNames: new Map([['adm', 'Admisiones']]),
    doctors: [],
    liveAppointments: [],
    agendaLoaded: true,
    calls: [],
    officesCalledToday: new Set(),
    hours: {
      morningStart: '07:00',
      morningEnd: '12:00',
      afternoonStart: '13:00',
      afternoonEnd: '17:00',
    },
    now: '09:00',
    // Sin columna Paciente: la ventanilla la muestra igual.
    columns: [col('office'), col('patient', false)],
    abbreviations: [],
    documents: new Map(),
    programs: new Map(),
    specialties: new Map(),
    sharedOffices: new Set(['d1', 'd2']),
    deskRooms: new Map([
      ['d1', 'sala-a'],
      ['d2', 'sala-b'],
    ]),
    ...over,
  };
}

describe('cartelera con ventanillas (reglas 16–17)', () => {
  it('las ventanillas se ven siempre, sin citas ni llamados', () => {
    const slots = buildPhoto(photo());
    expect(slots.map((s) => [s.officeId, s.roomId, s.ticketId])).toEqual([
      ['d1', 'sala-a', null],
      ['d2', 'sala-b', null],
    ]);
  });

  it('una ventanilla con funciones dice lo que hace, no "Admisiones" (SPEC-63)', () => {
    const names = (functions: string[]) =>
      buildPhoto(photo({ deskFunctions: new Map([['d1', functions]]) })).map(
        (s) => s.serviceName,
      );
    expect(names([])).toEqual(['Admisiones', 'Admisiones']);
    expect(names(['Reclamar resultados'])).toEqual([
      'Reclamar resultados',
      'Admisiones',
    ]);
    expect(names(['Admisionar', 'Agendar citas'])).toEqual(['', 'Admisiones']);
  });

  it('la casilla llamada lleva el nombre aunque la columna esté apagada', () => {
    const [slot] = buildPhoto(
      photo({
        calls: [
          {
            id: 't1',
            officeId: 'd1',
            professionalId: null,
            serviceId: 'adm',
            calledAt: new Date(),
            timesCalled: 1,
            patientName: 'Juan Pérez',
            appointmentId: null,
          },
        ],
      }),
    );
    expect(slot.patientName).toBe('Juan Pérez');
    expect(slot.ticketId).toBe('t1');
  });
});

describe('filtro por televisor (regla 16)', () => {
  const filter: ScreenFilter = {
    ...NO_FILTER,
    offices: new Map([
      ['tv-a', new Set(['d1', 'o9'])],
      ['tv-b', new Set(['d2', 'o9'])],
      ['tv-x', new Set(['o9'])],
    ]),
  };
  const slots = buildPhoto(photo());
  const other = { ...slots[0], officeId: 'o9', seat: 'o9', roomId: undefined };
  const all = [...slots, other];

  it('cada TV ve solo las ventanillas y los consultorios de su lista', () => {
    const ids = (screen: string) =>
      slotsForScreen(all, screen, filter).map((s) => s.officeId);
    expect(ids('tv-a')).toEqual(['d1', 'o9']);
    expect(ids('tv-b')).toEqual(['d2', 'o9']);
    expect(ids('tv-x')).toEqual(['o9']);
  });

  it('el llamado de una ventanilla solo llega a los TV que la muestran', () => {
    const event = {
      type: 'ticket.called' as const,
      repeated: false,
      slot: {
        ...slots[0],
        ticketId: 't1',
        patientName: 'Juan Pérez',
        calledAt: new Date().toISOString(),
      },
    };
    expect(eventForScreen(event, 'tv-a', filter)).toBe(event);
    expect(eventForScreen(event, 'tv-b', filter)).toBeNull();
  });

  it('a los televisores no les llega admissions.changed', () => {
    expect(
      eventForScreen(
        { type: 'admissions.changed', roomIds: ['sala-a'] },
        'tv-a',
        filter,
      ),
    ).toBeNull();
  });
});
