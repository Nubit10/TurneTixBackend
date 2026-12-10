import type { BoardColumn } from '../../board/helpers/board-columns';
import type {
  RealtimeEvent,
  Slot,
} from '../../realtime/interfaces/realtime-event';
import {
  checkCoverage,
  type Coverage,
  doctorVisible,
  EMPTY_SERVICE,
  groupNameKey,
  NO_SERVICE,
  prepareCoverage,
  REPEATED_SERVICE,
  slotVisible,
  uncoveredDoctors,
  UNKNOWN_SERVICE,
  unknownItem,
} from './coverage';
import {
  columnsForScreen,
  eventForScreen,
  type GroupFilter,
  NO_GROUPS,
  slotsForScreen,
} from './group-filter';
import {
  cleanPresentation,
  presentationProblem,
  storedPresentation,
} from './presentation';

const cov = (c: Partial<Coverage> & { serviceId: string }): Coverage => ({
  all: false,
  generalConsultation: false,
  programIds: [],
  specialtyIds: [],
  ...c,
});

const known = {
  services: new Set(['S1', 'S2']),
  programs: new Map([
    ['P1', 'S1'],
    ['P2', 'S1'],
    ['P9', 'S2'],
  ]),
  specialties: new Map([['E1', 'S1']]),
};

describe('cobertura válida', () => {
  it('rechaza vacía, servicio repetido, desconocido o que no cubre nada', () => {
    expect(checkCoverage([], known)).toEqual({ problem: NO_SERVICE });
    expect(
      checkCoverage(
        [
          cov({ serviceId: 'S1', all: true }),
          cov({ serviceId: 'S1', all: true }),
        ],
        known,
      ),
    ).toEqual({ problem: REPEATED_SERVICE });
    expect(checkCoverage([cov({ serviceId: 'X', all: true })], known)).toEqual({
      problem: UNKNOWN_SERVICE,
    });
    expect(checkCoverage([cov({ serviceId: 'S1' })], known)).toEqual({
      problem: EMPTY_SERVICE,
    });
  });

  it('un programa de otro servicio o una especialidad que no existe: 400', () => {
    expect(
      checkCoverage([cov({ serviceId: 'S1', programIds: ['P9'] })], known),
    ).toEqual({
      problem: unknownItem('programas'),
    });
    expect(
      checkCoverage([cov({ serviceId: 'S1', specialtyIds: ['E9'] })], known),
    ).toEqual({
      problem: unknownItem('especialidades'),
    });
  });

  it('con all guarda vacío; sin all quita repetidos', () => {
    expect(
      checkCoverage(
        [
          cov({ serviceId: 'S1', all: true, programIds: ['P1'] }),
          cov({ serviceId: 'S2', generalConsultation: true }),
        ],
        known,
      ),
    ).toEqual({
      coverage: [
        cov({ serviceId: 'S1', all: true }),
        cov({ serviceId: 'S2', generalConsultation: true }),
      ],
    });
    expect(
      checkCoverage(
        [cov({ serviceId: 'S1', programIds: ['P1', 'P1'] })],
        known,
      ),
    ).toEqual({
      coverage: [cov({ serviceId: 'S1', programIds: ['P1'] })],
    });
  });

  it('el nombre se compara sin mayúsculas ni espacios de más', () => {
    expect(groupNameKey('  Sala   PYM ')).toBe(groupNameKey('sala pym'));
  });
});

describe('quién sale en un grupo', () => {
  const current = new Map([
    ['D-PYM', { programs: ['P1'], specialties: [] }],
    ['D-DOS', { programs: ['P1', 'P2'], specialties: [] }],
    ['D-ESP', { programs: [], specialties: ['E1'] }],
  ]);
  const pym = prepareCoverage([cov({ serviceId: 'S1', programIds: ['P1'] })]);
  const p2 = prepareCoverage([cov({ serviceId: 'S1', programIds: ['P2'] })]);
  const general = prepareCoverage([
    cov({ serviceId: 'S1', generalConsultation: true }),
  ]);
  const whole = prepareCoverage([cov({ serviceId: 'S1', all: true })]);
  const at = (professionalId: string | null, serviceId = 'S1') => ({
    serviceId,
    professionalId,
  });

  it('servicio no cubierto: no; servicio entero: sí', () => {
    expect(doctorVisible(pym, at('D-PYM', 'S2'), current)).toBe(false);
    expect(doctorVisible(whole, at('D-LIBRE'), current)).toBe(true);
  });

  it('programa o especialidad vigente cubierto; con dos programas sale en los dos', () => {
    expect(doctorVisible(pym, at('D-PYM'), current)).toBe(true);
    expect(doctorVisible(p2, at('D-PYM'), current)).toBe(false);
    expect(doctorVisible(pym, at('D-DOS'), current)).toBe(true);
    expect(doctorVisible(p2, at('D-DOS'), current)).toBe(true);
    expect(doctorVisible(pym, at('D-ESP'), current)).toBe(false);
  });

  it('sin programa ni especialidad, o sin médico: según la consulta general', () => {
    expect(doctorVisible(general, at('D-NADA'), current)).toBe(true);
    expect(doctorVisible(pym, at('D-NADA'), current)).toBe(false);
    expect(doctorVisible(general, at(null), current)).toBe(true);
    expect(doctorVisible(general, at('D-PYM'), current)).toBe(false);
  });

  it('la casilla libre se decide por los médicos de hoy en ese consultorio', () => {
    const byOffice = new Map([['O1', ['D-PYM']]]);
    const free = { officeId: 'O1', serviceId: 'S1', professionalId: null };
    expect(slotVisible(pym, free, current, byOffice)).toBe(true);
    expect(slotVisible(general, free, current, byOffice)).toBe(false);
    const empty = { officeId: 'O2', serviceId: 'S1', professionalId: null };
    expect(slotVisible(general, empty, current, byOffice)).toBe(true);
    expect(slotVisible(pym, empty, current, byOffice)).toBe(false);
  });

  it('el aviso lista justo a los que no salen en ningún grupo', () => {
    const doctors = [
      { id: 'D-PYM', serviceId: 'S1' },
      { id: 'D-ESP', serviceId: 'S1' },
      { id: 'D-OTRO', serviceId: 'S2' },
    ];
    expect(
      uncoveredDoctors(
        [[cov({ serviceId: 'S1', programIds: ['P1'] })]],
        doctors,
        current,
      ).map((d) => d.id),
    ).toEqual(['D-ESP', 'D-OTRO']);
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
  const filter: GroupFilter = {
    ...NO_GROUPS,
    groupOfScreen: new Map([['TV-PYM', 'G-PYM']]),
    coverage: new Map([
      [
        'G-PYM',
        prepareCoverage([cov({ serviceId: 'S1', programIds: ['P1'] })]),
      ],
    ]),
    presentation: new Map([['G-PYM', { show: 'program' as const }]]),
    current: new Map([['D-PYM', { programs: ['P1'], specialties: [] }]]),
    doctorsByOffice: new Map([['O1', ['D-PYM']]]),
    labels: {
      service: new Map([['S1', 'CE']]),
      program: new Map([['D-PYM', 'PYM']]),
      specialty: new Map(),
    },
    columns,
  };

  it('sin grupo: el mismo arreglo y las mismas columnas', () => {
    const slots = [slot('O1', 'D-PYM'), slot('O2', 'D-OTRO')];
    expect(slotsForScreen(slots, 'TV-SUELTO', filter)).toBe(slots);
    expect(columnsForScreen(columns, 'TV-SUELTO', filter)).toBe(columns);
  });

  it('con grupo: solo sus casillas, con la columna Servicio del grupo', () => {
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
});
