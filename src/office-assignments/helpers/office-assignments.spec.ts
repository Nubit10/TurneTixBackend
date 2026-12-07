import { buildSchedule, slotsOf } from '../../appointments/helpers/schedule';
import { Shift } from '../../professionals/interfaces/shift';
import { moveMessage } from './move-message';
import {
  Doctor,
  planTemporary,
  planUsual,
  SAME_USUAL,
  shiftsCross,
} from './office-capacity';
import {
  AssignmentLike,
  assignmentOn,
  closingOf,
  officeIdOn,
  periodLabel,
  periodProblem,
} from './office-of-day';

const assignment = (over: Partial<AssignmentLike>): AssignmentLike => ({
  id: 'a1',
  professionalId: 'p1',
  officeId: 'o2',
  startDate: '2026-12-10',
  endDate: '2026-12-12',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  cancelledAt: null,
  ...over,
});

const doctor = (over: Partial<Doctor>): Doctor => ({
  id: 'p1',
  name: 'Ana',
  shift: Shift.MORNING,
  officeId: 'o1',
  ...over,
});

describe('consultorio del día', () => {
  const p1 = { id: 'p1', officeId: 'o1' };

  it('dentro del plazo, extremos incluidos, está en el temporal', () => {
    const list = [assignment({})];
    expect(officeIdOn(p1, list, '2026-12-10')).toBe('o2');
    expect(officeIdOn(p1, list, '2026-12-12')).toBe('o2');
    expect(officeIdOn(p1, list, '2026-12-13')).toBe('o1');
  });

  it('una cancelada o de otro médico no cuenta', () => {
    expect(
      officeIdOn(p1, [assignment({ cancelledAt: new Date() })], '2026-12-10'),
    ).toBe('o1');
    expect(
      officeIdOn(p1, [assignment({ professionalId: 'p2' })], '2026-12-10'),
    ).toBe('o1');
  });

  it('si dos se solapan manda la más reciente', () => {
    const list = [
      assignment({ id: 'old' }),
      assignment({
        id: 'new',
        officeId: 'o3',
        createdAt: new Date('2026-12-02T00:00:00Z'),
      }),
    ];
    expect(assignmentOn(list, 'p1', '2026-12-11')?.id).toBe('new');
  });

  it('la tarjeta dice solo hoy, solo este día o hasta el DD/MM', () => {
    const one = { endDate: '2026-12-10' };
    expect(periodLabel(one, '2026-12-10', '2026-12-10')).toBe('solo hoy');
    expect(periodLabel(one, '2026-12-10', '2026-12-09')).toBe('solo este día');
    expect(
      periodLabel({ endDate: '2026-12-12' }, '2026-12-10', '2026-12-10'),
    ).toBe('hasta el 12/12');
  });

  it('el plazo: no hacia atrás, fin no antes del inicio, máximo un año', () => {
    const today = '2026-12-10';
    expect(periodProblem({ from: today, to: today, today })).toBeNull();
    expect(periodProblem({ from: '2026-12-09', to: today, today })).toMatch(
      /ya pasó/,
    );
    expect(periodProblem({ from: today, to: '2026-12-09', today })).toMatch(
      /antes del día/,
    );
    expect(periodProblem({ from: today, to: '2027-12-12', today })).toMatch(
      /mayor a un año/,
    );
  });

  it('cancelar: de hoy entero, empezado se recorta a ayer, terminado no', () => {
    const today = '2026-12-11';
    expect(closingOf(assignment({ startDate: today }), today)).toEqual({
      type: 'cancel',
    });
    expect(closingOf(assignment({}), today)).toEqual({
      type: 'trim',
      endDate: '2026-12-10',
    });
    expect(closingOf(assignment({ endDate: '2026-12-10' }), today)).toBeNull();
    expect(closingOf(assignment({ cancelledAt: new Date() }), today)).toEqual({
      type: 'none',
    });
  });
});

describe('cupo del consultorio', () => {
  const ana = doctor({});
  const beto = doctor({ id: 'p2', name: 'Beto', officeId: 'o2' });
  const caro = doctor({ id: 'p3', name: 'Caro', officeId: 'o2' });
  const base = {
    professional: ana,
    officeId: 'o2',
    from: '2026-12-10',
    to: '2026-12-10',
    assignments: [],
  };

  it('la jornada completa se cruza con todo; mañana y tarde no', () => {
    expect(shiftsCross(Shift.FULL_DAY, Shift.AFTERNOON)).toBe(true);
    expect(shiftsCross(Shift.MORNING, Shift.AFTERNOON)).toBe(false);
  });

  it('el del destino sin citas no estorba', () => {
    const plan = planTemporary({
      ...base,
      professionals: [ana, beto],
      patients: {},
    });
    expect(plan).toEqual({
      type: 'ready',
      moves: [{ professionalId: 'p1', officeId: 'o2' }],
    });
  });

  it('con uno con citas se pregunta, con sus pacientes', () => {
    const plan = planTemporary({
      ...base,
      professionals: [ana, beto],
      patients: { p2: 4 },
    });
    expect(plan).toEqual({
      type: 'conflict',
      conflicts: [
        { id: 'p2', name: 'Beto', shift: Shift.MORNING, patients: 4 },
      ],
    });
  });

  it('continuar mueve solo al pedido; intercambiar mueve a los dos', () => {
    const request = {
      ...base,
      professionals: [ana, beto],
      patients: { p2: 4 },
    };
    expect(planTemporary({ ...request, onConflict: 'continue' })).toEqual({
      type: 'ready',
      moves: [{ professionalId: 'p1', officeId: 'o2' }],
    });
    expect(planTemporary({ ...request, onConflict: 'swap' })).toEqual({
      type: 'ready',
      moves: [
        { professionalId: 'p1', officeId: 'o2' },
        { professionalId: 'p2', officeId: 'o1' },
      ],
    });
  });

  it('con dos con citas no cabe un tercero, aunque se insista', () => {
    const plan = planTemporary({
      ...base,
      professionals: [ana, beto, caro],
      patients: { p2: 1, p3: 2 },
      onConflict: 'continue',
    });
    expect(plan.type).toBe('error');
    if (plan.type === 'error')
      expect(plan.message).toContain('Beto y Caro con pacientes');
  });

  it('el de la otra jornada no cuenta', () => {
    const tarde = doctor({ ...beto, shift: Shift.AFTERNOON });
    expect(
      planTemporary({
        ...base,
        professionals: [ana, tarde],
        patients: { p2: 3 },
      }).type,
    ).toBe('ready');
  });

  it('el que llegó al destino por otro temporal también choca', () => {
    const dani = doctor({ id: 'p4', name: 'Dani', officeId: 'o9' });
    const plan = planTemporary({
      ...base,
      professionals: [ana, dani],
      assignments: [assignment({ professionalId: 'p4', officeId: 'o2' })],
      patients: { p4: 1 },
    });
    expect(plan.type).toBe('conflict');
  });

  it('si ya está en ese consultorio todo el plazo no hay nada que mover', () => {
    const plan = planTemporary({
      ...base,
      officeId: 'o1',
      professionals: [ana],
      patients: {},
    });
    expect(plan).toEqual({
      type: 'error',
      message: 'El médico ya está en ese consultorio todo el plazo.',
    });
  });

  it('no se intercambia sin consultorio que ofrecer', () => {
    const sin = doctor({ officeId: null });
    const plan = planTemporary({
      ...base,
      professional: sin,
      professionals: [sin, beto],
      patients: { p2: 1 },
      onConflict: 'swap',
    });
    expect(plan).toEqual({
      type: 'error',
      message: 'Ana no tiene consultorio para intercambiar.',
    });
  });

  it('definitivo: mira el habitual de los demás y no el mismo', () => {
    expect(
      planUsual({
        professional: ana,
        officeId: 'o1',
        professionals: [ana],
        patients: {},
      }),
    ).toEqual({ type: 'error', message: SAME_USUAL });
    expect(
      planUsual({
        professional: ana,
        officeId: 'o2',
        professionals: [ana, beto],
        patients: { p2: 2 },
      }).type,
    ).toBe('conflict');
    expect(
      planUsual({
        professional: ana,
        officeId: 'o2',
        professionals: [ana, beto],
        patients: { p2: 2 },
        onConflict: 'swap',
      }),
    ).toEqual({
      type: 'ready',
      moves: [
        { professionalId: 'p1', officeId: 'o2' },
        { professionalId: 'p2', officeId: 'o1' },
      ],
    });
  });

  it('el aviso dice a quién, con cuántos, a dónde y por cuánto', () => {
    expect(
      moveMessage({
        professional: 'Ana',
        patients: 5,
        office: 'Consultorio 3',
        service: 'Odontología',
        period: { from: '2026-12-10', to: '2026-12-12' },
        today: '2026-12-10',
        swappedWith: ['Beto'],
      }),
    ).toBe(
      'Se movió a Ana con sus 5 pacientes al Consultorio 3 de Odontología, hasta el 12/12, intercambiado con Beto.',
    );
    expect(
      moveMessage({
        professional: 'Ana',
        patients: 0,
        office: 'C1',
        service: null,
        period: { from: '2026-12-10', to: '2026-12-10' },
        today: '2026-12-10',
      }),
    ).toBe('Se movió a Ana (sin pacientes en ese plazo) al C1, solo hoy.');
  });
});

describe('parrilla del día', () => {
  const hours = {
    morningStart: '07:00',
    morningEnd: '12:00',
    afternoonStart: '13:00',
    afternoonEnd: '17:00',
  };
  const doc = (id: string, shift: Shift, extra: object = {}) => ({
    professionalId: id,
    name: id,
    shift,
    serviceId: 's1',
    service: 'Consulta',
    officeId: null,
    office: null,
    officeService: null,
    officeNumber: null,
    temporary: false,
    ...extra,
  });

  it('las franjas caben completas en la jornada', () => {
    expect(slotsOf('07:00', '08:00', 12)).toEqual([
      '07:00',
      '07:12',
      '07:24',
      '07:36',
      '07:48',
    ]);
    expect(slotsOf('07:00', '07:50', 12).at(-1)).toBe('07:36');
    expect(slotsOf('07:00', '12:00', 15).at(-1)).toBe('11:45');
  });

  it('cada médico en su jornada; el de día completo en las dos', () => {
    const { blocks } = buildSchedule({
      hours,
      appointmentMinutes: 15,
      doctors: [doc('m', Shift.MORNING), doc('f', Shift.FULL_DAY)],
      items: [],
    });
    expect(blocks[0].columns.map((c) => c.professionalId).sort()).toEqual([
      'f',
      'm',
    ]);
    expect(blocks[1].columns.map((c) => c.professionalId)).toEqual(['f']);
  });

  it('una hora fuera de franja abre su fila; dos a la misma hora van juntas', () => {
    const { blocks } = buildSchedule({
      hours,
      appointmentMinutes: 15,
      doctors: [doc('m', Shift.MORNING)],
      items: [
        { professionalId: 'm', time: '07:09', value: 'a' },
        { professionalId: 'm', time: '07:09', value: 'b' },
      ],
    });
    expect(blocks[0].rows).toContainEqual({ time: '07:09', bookable: false });
    expect(blocks[0].cells['m|07:09']).toEqual(['a', 'b']);
    expect(blocks[0].columns[0].appointments).toBe(2);
  });

  it('el de mañana con pacientes de tarde ese día tiene columna en la tarde', () => {
    const { blocks } = buildSchedule({
      hours,
      appointmentMinutes: 15,
      doctors: [doc('m', Shift.MORNING)],
      items: [{ professionalId: 'm', time: '14:00', value: 'x' }],
    });
    expect(blocks[1].columns.map((c) => c.professionalId)).toEqual(['m']);
  });

  it('la cita de un médico sin columna va a fuera de horario', () => {
    const { outsideHours } = buildSchedule({
      hours,
      appointmentMinutes: 15,
      doctors: [],
      items: [{ professionalId: 'v', time: '08:00', value: 'x' }],
    });
    expect(outsideHours).toEqual(['x']);
  });
});
