import { INITIAL_SETTINGS } from './initial-settings';
import {
  SECTION_NAME_ERRORS,
  storedSectionNames,
  validSectionNames,
} from './section-names';
import {
  cutoffProblem,
  endAfterCutoffProblem,
  shiftProblem,
  toMinutes,
} from './shifts';

const hours = {
  appointmentMinutes: 15,
  morningStart: '07:00',
  morningEnd: '12:00',
  afternoonStart: '13:00',
  afternoonEnd: '17:00',
};
const rules = {
  morningCutoff: '12:35',
  afternoonCutoff: '19:00',
  closeGraceMinutes: 30,
};

describe('Horas (SPEC-07)', () => {
  it('formato estricto HH:MM: rechaza " 12:40", "9:00" y "24:00"', () => {
    expect(toMinutes('07:30')).toBe(450);
    expect(toMinutes(' 12:40')).toBeNaN();
    expect(toMinutes('9:00')).toBeNaN();
    expect(toMinutes('24:00')).toBeNaN();
  });
});

describe('Coherencia de las jornadas (guardarConfiguracion)', () => {
  it('el horario de partida es válido', () => {
    expect(shiftProblem(hours)).toBeNull();
    expect(shiftProblem(INITIAL_SETTINGS)).toBeNull();
  });

  it('una jornada que termina antes de empezar', () => {
    expect(shiftProblem({ ...hours, morningEnd: '06:00' })).toBe(
      'La jornada de la mañana tiene que terminar después de empezar.',
    );
    expect(shiftProblem({ ...hours, afternoonEnd: '13:00' })).toBe(
      'La jornada de la tarde tiene que terminar después de empezar.',
    );
  });

  it('una jornada donde no cabe ni una consulta', () => {
    expect(
      shiftProblem({ ...hours, appointmentMinutes: 60, morningEnd: '07:30' }),
    ).toBe('En la jornada de la mañana no cabe ni una consulta de 60 minutos.');
  });

  it('la tarde no empieza antes de que termine la mañana', () => {
    expect(shiftProblem({ ...hours, afternoonStart: '11:00' })).toBe(
      'La jornada de la tarde no puede empezar antes de que termine la de la mañana.',
    );
  });
});

describe('Cierre automático contra las jornadas', () => {
  it('mover el fin de la mañana después del tope se rechaza', () => {
    expect(endAfterCutoffProblem({ morningEnd: '13:00' }, hours, rules)).toBe(
      'El cierre automático de la mañana es a las 12:35; súbelo en Cierre automático de turnos antes de cambiar el fin de la jornada.',
    );
  });

  it('solo cuenta si el fin cambia', () => {
    const late = { ...hours, morningEnd: '13:00' };
    expect(endAfterCutoffProblem({ morningEnd: '13:00' }, late, rules)).toBe(
      null,
    );
    expect(endAfterCutoffProblem({}, hours, rules)).toBeNull();
    expect(
      endAfterCutoffProblem({ afternoonEnd: '18:00' }, hours, rules),
    ).toBeNull();
  });

  it('un tope no puede ser antes del fin de su jornada', () => {
    expect(cutoffProblem(rules, hours)).toBeNull();
    expect(cutoffProblem({ ...rules, morningCutoff: '11:59' }, hours)).toBe(
      'El cierre de los turnos de la mañana no puede ser antes del fin de la jornada de la mañana.',
    );
    expect(cutoffProblem({ ...rules, afternoonCutoff: '16:00' }, hours)).toBe(
      'El cierre de los turnos de la tarde no puede ser antes del fin de la jornada de la tarde.',
    );
  });
});

describe('Nombres de las secciones (nombres-secciones.test.mjs)', () => {
  it('acepta llaves del catálogo, recorta y quita los iguales al de fábrica', () => {
    expect(
      validSectionNames({
        offices: '  Salas de atención ',
        services: 'Servicios',
      }),
    ).toEqual({ offices: 'Salas de atención' });
  });

  it('rechaza llave inexistente o de acción, vacío, largo y caracteres de control', () => {
    expect(() => validSectionNames({ nope: 'X' })).toThrow(
      SECTION_NAME_ERRORS.unknown,
    );
    expect(() => validSectionNames({ 'action:manage-pins': 'PINES' })).toThrow(
      SECTION_NAME_ERRORS.unknown,
    );
    expect(() => validSectionNames({ offices: '   ' })).toThrow(
      SECTION_NAME_ERRORS.empty,
    );
    expect(() => validSectionNames({ offices: 'x'.repeat(41) })).toThrow(
      SECTION_NAME_ERRORS.tooLong,
    );
    expect(() => validSectionNames({ offices: 'Salas‮' })).toThrow(
      SECTION_NAME_ERRORS.forbidden,
    );
    expect(() => validSectionNames(['offices'])).toThrow(
      SECTION_NAME_ERRORS.unknown,
    );
  });

  it('la lectura tolerante descarta lo que no sirve y no rompe', () => {
    expect(
      storedSectionNames({
        offices: 'Salas',
        retired: 'Vieja',
        users: 42,
        services: 'Servicios',
      }),
    ).toEqual({ offices: 'Salas' });
    expect(storedSectionNames(null)).toEqual({});
    expect(storedSectionNames('texto')).toEqual({});
  });
});
