import { Shift } from '../../professionals/interfaces/shift';
import {
  abbreviate,
  abbreviationsProblem,
  backgroundProblem,
  type BoardColumn,
  columnsProblem,
  INITIAL_COLUMNS,
  patientDataFor,
  storedAbbreviations,
  storedColumns,
} from './board-columns';
import {
  buildPhoto,
  calledSlot,
  labelDoctor,
  type PhotoInput,
} from './board-photo';
import { placeIcon } from './place-icon';

const HOURS = {
  morningStart: '07:00',
  morningEnd: '12:00',
  afternoonStart: '13:00',
  afternoonEnd: '17:00',
};
const col = (field: BoardColumn['field'], active = true): BoardColumn => ({
  field,
  title: field,
  active,
});
const at = (h: number) => new Date(Date.UTC(2026, 11, 8, h));

function input(over: Partial<PhotoInput> = {}): PhotoInput {
  return {
    offices: [
      { id: 'o2', name: 'CONS 10', number: 10, serviceId: 's' },
      { id: 'o1', name: 'CONS 2', number: 2, serviceId: 's' },
      { id: 'o3', name: 'CONS 3', number: 3, serviceId: 's' },
    ],
    serviceNames: new Map([['s', 'Consulta externa']]),
    doctors: [
      {
        id: 'ana',
        name: 'ANA',
        isActive: true,
        attends: true,
        officeId: 'o1',
        usualShift: Shift.MORNING,
      },
      {
        id: 'luis',
        name: 'LUIS',
        isActive: true,
        attends: true,
        officeId: 'o2',
        usualShift: Shift.FULL_DAY,
      },
      {
        id: 'eva',
        name: 'EVA',
        isActive: true,
        attends: true,
        officeId: 'o3',
        usualShift: Shift.FULL_DAY,
      },
    ],
    liveAppointments: [],
    agendaLoaded: false,
    calls: [],
    officesCalledToday: new Set(),
    hours: HOURS,
    now: '09:00',
    columns: [...INITIAL_COLUMNS],
    abbreviations: [],
    documents: new Map(),
    programs: new Map(),
    specialties: new Map(),
    ...over,
  };
}

describe('qué consultorios se ven', () => {
  it('sin agenda cargada: los que tienen médico que atiende, por nombre', () => {
    const slots = buildPhoto(input());
    expect(slots.map((s) => s.officeId)).toEqual(['o1', 'o3', 'o2']);
  });

  it('con agenda (aunque cancelada): solo los de citas o llamados', () => {
    const none = buildPhoto(input({ agendaLoaded: true }));
    expect(none).toEqual([]);
    const some = buildPhoto(
      input({
        agendaLoaded: true,
        liveAppointments: [{ professionalId: 'ana', time: '08:00' }],
        officesCalledToday: new Set(['o3']),
      }),
    );
    expect(some.map((s) => s.officeId)).toEqual(['o1', 'o3']);
  });

  it('un médico que no atiende no enciende su consultorio', () => {
    const slots = buildPhoto(
      input({
        agendaLoaded: true,
        doctors: [
          {
            id: 'ana',
            name: 'ANA',
            isActive: true,
            attends: false,
            officeId: 'o1',
            usualShift: null,
          },
        ],
        liveAppointments: [{ professionalId: 'ana', time: '08:00' }],
      }),
    );
    expect(slots).toEqual([]);
  });
});

describe('casillas', () => {
  it('libre: rotula, sin turno', () => {
    const [slot] = buildPhoto(input());
    expect(slot).toMatchObject({
      officeId: 'o1',
      seat: 'o1',
      ticketId: null,
      professionalName: 'ANA',
    });
    expect(slot).not.toHaveProperty('patientName');
  });

  it('SPEC-54: diente en odontología, fonendoscopio en las demás consultas', () => {
    const icons = (over: Partial<PhotoInput>) =>
      Object.fromEntries(
        buildPhoto(input(over)).map((s) => [s.officeId, s.icon]),
      );
    expect(icons({})).toEqual({
      o1: 'stethoscope',
      o2: 'stethoscope',
      o3: 'stethoscope',
    });
    expect(
      icons({
        programs: new Map([['eva', ['Salud oral']]]),
        sharedOffices: new Set(['o2']),
      }),
    ).toEqual({ o1: 'stethoscope', o3: 'tooth', o2: null });
    expect(
      icons({
        serviceNames: new Map([['s', 'ODONTOLOGÍA']]),
        deskRooms: new Map([['o1', 'r1']]),
      }),
    ).toEqual({ o1: null, o3: 'tooth', o2: 'tooth' });
    expect(placeIcon(['Consulta externa', 'CONS 01 - ODONT.'], false)).toBe(
      'tooth',
    );
    expect(placeIcon(['Pediatría', null, undefined], false)).toBe(
      'stethoscope',
    );
  });

  it('SPEC-43: con nombre en pantalla, ese y sin número; el orden no cambia', () => {
    const base = input();
    const offices = base.offices.map((o) =>
      o.id === 'o1' ? { ...o, screenName: 'Zona materna' } : o,
    );
    const [slot, ...rest] = buildPhoto({ ...base, offices });
    expect(slot).toMatchObject({
      officeId: 'o1',
      officeName: 'Zona materna',
      place: 'Zona materna',
      officeNumber: null,
    });
    expect(rest).toEqual(buildPhoto(base).slice(1));
  });

  it('dos médicos llamando en un consultorio: dos casillas, el último de cada puesto', () => {
    const call = (professionalId: string, code: string, h: number) => ({
      id: `id-${code}`,
      officeId: 'o1',
      professionalId,
      serviceId: 's',
      calledAt: at(h),
      timesCalled: 1,
      patientName: 'PEPA PEREZ',
      appointmentId: code,
    });
    const slots = buildPhoto(
      input({
        calls: [
          call('ana', 'C-001', 8),
          call('luis', 'C-010', 9),
          call('ana', 'C-004', 10),
        ],
        officesCalledToday: new Set(['o1']),
        documents: new Map([['C-004', 'CC 1.234.567']]),
        columns: [col('patient'), col('document'), col('service')],
      }),
    ).filter((s) => s.officeId === 'o1');
    expect(slots.map((s) => [s.seat, s.ticketId])).toEqual([
      ['o1:ana', 'id-C-004'],
      ['o1:luis', 'id-C-010'],
    ]);
    expect(slots[0]).toMatchObject({
      patientName: 'PEPA PEREZ',
      documentLast4: '4567',
    });
  });

  it('SPEC-42: el nombre viene siempre; el documento, solo con su columna', () => {
    const slotFor = (patientName: string | null) =>
      buildPhoto(
        input({
          calls: [
            {
              id: 't1',
              officeId: 'o1',
              professionalId: 'ana',
              serviceId: 's',
              calledAt: at(8),
              timesCalled: 1,
              patientName,
              appointmentId: 'c1',
            },
          ],
          documents: new Map([['C-001', 'CC 1.234.567']]),
          columns: [col('office'), col('patient', false)],
        }),
      )[0];
    expect(slotFor('PEPA')).toMatchObject({
      ticketId: 't1',
      patientName: 'PEPA',
    });
    expect(slotFor('PEPA')).not.toHaveProperty('documentLast4');
    // Un turno viejo sin nombre: ocupado, y el nombre en null.
    expect(slotFor(null)).toMatchObject({ ticketId: 't1', patientName: null });
  });

  it('SPEC-42: el aviso en vivo, solo de una casilla ocupada', () => {
    const [free] = buildPhoto(input());
    expect(calledSlot(free)).toBeNull();
    expect(calledSlot(null)).toBeNull();
  });

  it('SPEC-52: el servicio siempre completo; el programa y la especialidad, abreviados', () => {
    const slots = buildPhoto(
      input({
        // Lo que un negocio dejó guardado antes de retirar la columna.
        columns: [
          { ...col('service'), show: 'programOrSpecialty' },
          col('program'),
          col('specialty'),
        ],
        abbreviations: [
          { name: 'CONSULTA EXTERNA', short: 'C. EXT.' },
          { name: 'Crecimiento y desarrollo', short: 'CyD' },
          { name: 'PEDIATRIA', short: 'PED.' },
        ],
        programs: new Map([
          ['ana', ['Crecimiento y desarrollo']],
          ['luis', ['A', 'B']],
        ]),
        specialties: new Map([['luis', ['Pediatría']]]),
      }),
    );
    const by = new Map(slots.map((s) => [s.officeId, s]));
    for (const slot of slots) expect(slot.serviceName).toBe('Consulta externa');
    expect(by.get('o1')?.program).toBe('CyD');
    expect(by.get('o2')).not.toHaveProperty('program');
    expect(by.get('o2')?.specialty).toBe('PED.');
  });
});

describe('quién rotula', () => {
  const shifts: Record<string, Shift> = {
    m: Shift.MORNING,
    t: Shift.AFTERNOON,
    c: Shift.FULL_DAY,
  };
  const of = (d: { id: string }) => shifts[d.id];
  it('el de la jornada que corre; si no, el que la trabaja; si no, el primero', () => {
    expect(
      labelDoctor([{ id: 'c' }, { id: 't' }], Shift.AFTERNOON, of)?.id,
    ).toBe('t');
    expect(
      labelDoctor([{ id: 'm' }, { id: 'c' }], Shift.AFTERNOON, of)?.id,
    ).toBe('c');
    expect(
      labelDoctor([{ id: 'm' }, { id: 'm' }], Shift.AFTERNOON, of)?.id,
    ).toBe('m');
  });
});

describe('ajustes de la cartelera', () => {
  const offices = new Set(['o1']);
  it('columnas: repetidas, título, máximo 5 activas, opciones en su columna', () => {
    expect(columnsProblem([col('patient'), col('patient')], offices)).toMatch(
      /repetida/,
    );
    expect(
      columnsProblem([{ ...col('patient'), title: ' ' }], offices),
    ).toMatch(/título/);
    expect(
      columnsProblem([{ ...col('service'), title: 'x'.repeat(25) }], offices),
    ).toMatch(/largo/);
    const six = [
      'patient',
      'document',
      'service',
      'office',
      'professional',
      'calledAt',
    ].map((f) => col(f as BoardColumn['field']));
    expect(columnsProblem(six, offices)).toMatch(/5 columnas/);
    expect(
      columnsProblem([{ ...col('service'), serviceIcon: true }], offices),
    ).toMatch(/icono/);
    expect(
      columnsProblem(
        [{ ...col('service'), showByOffice: { otro: 'program' } }],
        offices,
      ),
    ).toMatch(/no existe/);
    expect(columnsProblem([col('office', false)], offices)).toMatch(
      /al menos una/,
    );
    expect(
      columnsProblem(
        [
          {
            ...col('service'),
            show: 'program',
            showByOffice: { o1: 'service' },
          },
          col('office'),
        ],
        offices,
      ),
    ).toBeNull();
  });

  it('SPEC-42: al leer, sin la columna del código y con el paciente', () => {
    const fields = (value: unknown) =>
      storedColumns(value).map((c) => [c.field, c.active]);
    expect(
      fields([
        { field: 'code', active: true },
        { field: 'office', active: true },
      ]),
    ).toEqual([
      ['patient', true],
      ['office', true],
    ]);
    expect(
      fields([
        { field: 'office', active: true },
        { field: 'patient', active: false },
        { field: 'code', active: false },
      ]),
    ).toEqual([
      ['office', true],
      ['patient', true],
    ]);
    // Sin la columna del código no se toca nada.
    expect(
      fields([
        { field: 'office', active: true },
        { field: 'patient', active: false },
      ]),
    ).toEqual([
      ['office', true],
      ['patient', false],
    ]);
    // Con otras cinco activas no cabe: quedan esas cinco.
    const five = ['document', 'service', 'office', 'professional', 'calledAt'];
    expect(
      fields([
        ...five.map((field) => ({ field, active: true })),
        { field: 'code', active: false },
      ]),
    ).toEqual(five.map((field) => [field, true]));
  });

  it('al leer: descarta lo raro y vuelve a las de partida si no queda nada', () => {
    expect(storedColumns(null)).toEqual(INITIAL_COLUMNS);
    expect(
      storedColumns([{ field: 'nada' }, { field: 'office', active: false }]),
    ).toEqual(INITIAL_COLUMNS);
    expect(
      storedColumns([
        { field: 'office', title: '', active: true, show: 'program' },
      ]),
    ).toEqual([{ field: 'office', title: 'N.º', active: true }]);
  });

  it('SPEC-52: de fábrica, paciente y consultorio; sin «Servicio» no se agrega', () => {
    const fields = (value: unknown) => storedColumns(value).map((c) => c.field);
    expect(fields(null)).toEqual(['patient', 'office']);
    expect(fields([col('patient'), col('office')])).toEqual([
      'patient',
      'office',
    ]);
  });

  it('abreviaturas: sin tildes ni mayúsculas, sin repetir', () => {
    expect(
      abbreviate('Odontología', [{ name: ' ODONTOLOGIA ', short: 'ODONTO' }]),
    ).toBe('ODONTO');
    expect(
      abbreviationsProblem([
        { name: 'Odontología', short: 'O' },
        { name: 'ODONTOLOGIA', short: 'X' },
      ]),
    ).toMatch(/dos abreviaturas/);
    expect(
      abbreviationsProblem([{ name: 'A', short: 'x'.repeat(17) }]),
    ).toMatch(/larga/);
    expect(
      storedAbbreviations([
        { name: 'A', short: 'a' },
        { name: 'a', short: 'b' },
        3,
      ]),
    ).toEqual([{ name: 'A', short: 'a' }]);
  });

  it('fondo: fábrica, liso o https', () => {
    expect(backgroundProblem('')).toBeNull();
    expect(backgroundProblem('none')).toBeNull();
    expect(backgroundProblem('https://x.test/f.jpg')).toBeNull();
    expect(backgroundProblem('http://x.test/f.jpg')).toMatch(/https/);
    expect(backgroundProblem('/img/f.jpg')).toMatch(/https/);
  });

  it('documento: solo los últimos 4 dígitos, y solo con su columna', () => {
    expect(patientDataFor([col('document')], { document: '12' })).toEqual({});
    expect(
      patientDataFor([col('document')], { document: '1.234.567' }),
    ).toEqual({ documentLast4: '4567' });
  });
});
