import { BadRequestException } from '@nestjs/common';
import { assignmentDiff, currentFor } from '../../common/helpers/catalog-name';
import { Shift } from '../interfaces/shift';
import {
  assignableItems,
  PROGRAM_LABELS,
  SPECIALTY_LABELS,
} from './catalog-assignment';
import { fixedOfficeAfterEdit } from './fixed-office';
import { keepsFixedShift, shiftAfterEdit } from './fixed-shift';

describe('Jornada fija (SPEC-06, jornada-fija.test.mjs)', () => {
  it('con la jornada fija, la jornada queda en día completo aunque se pida otra', () => {
    expect(shiftAfterEdit({ requested: Shift.MORNING, fixed: true })).toBe(
      Shift.FULL_DAY,
    );
    expect(shiftAfterEdit({ fixed: true })).toBe(Shift.FULL_DAY);
  });

  it('sin la jornada fija, manda la que se pidió (o ninguna si no se tocó)', () => {
    expect(shiftAfterEdit({ requested: Shift.AFTERNOON, fixed: false })).toBe(
      Shift.AFTERNOON,
    );
    expect(shiftAfterEdit({ fixed: false })).toBeUndefined();
  });

  it('el interruptor sin tocar conserva lo que tenía', () => {
    expect(keepsFixedShift({ current: true })).toBe(true);
    expect(keepsFixedShift({ current: false })).toBe(false);
    expect(keepsFixedShift({ current: true, requested: false })).toBe(false);
  });
});

describe('Consultorio fijo (SPEC-06, consultorio-fijo.ts)', () => {
  const base = { current: false, changesOffice: false, withoutOffice: false };

  it('sin consultorio nunca es fijo, aunque lo pidan', () => {
    expect(
      fixedOfficeAfterEdit({ ...base, requested: true, withoutOffice: true }),
    ).toBe(false);
  });

  it('lo que marca el administrador manda', () => {
    expect(
      fixedOfficeAfterEdit({ ...base, changesOffice: true, requested: false }),
    ).toBe(false);
    expect(fixedOfficeAfterEdit({ ...base, requested: true })).toBe(true);
  });

  it('cambiar el consultorio a mano lo deja fijo; si no, conserva el de antes', () => {
    expect(fixedOfficeAfterEdit({ ...base, changesOffice: true })).toBe(true);
    expect(fixedOfficeAfterEdit({ ...base, current: true })).toBe(true);
    expect(fixedOfficeAfterEdit(base)).toBe(false);
  });
});

describe('Asignar programas y especialidades (SPEC-06)', () => {
  const item = (
    id: string,
    over: Partial<{ serviceId: string; isActive: boolean }> = {},
  ) => ({
    id,
    name: `Programa ${id}`,
    serviceId: 's1',
    isActive: true,
    ...over,
  });
  const ask = (
    requestedIds: string[],
    found = [item('a'), item('b')],
    currentIds: string[] = [],
  ) =>
    assignableItems({
      requestedIds,
      found,
      currentIds,
      serviceId: 's1',
      labels: PROGRAM_LABELS,
    });

  it('deja los pedidos, sin repetidos', () => {
    expect(ask(['a', 'b', 'a']).map((p) => p.id)).toEqual(['a', 'b']);
    expect(ask([])).toEqual([]);
  });

  it('uno que no existe, de otro servicio o desactivado se rechaza con su mensaje', () => {
    expect(() => ask(['x'])).toThrow(PROGRAM_LABELS.missing);
    expect(() => ask(['c'], [item('c', { serviceId: 's2' })])).toThrow(
      'El programa "Programa c" es de otro servicio que el del médico.',
    );
    expect(() => ask(['c'], [item('c', { isActive: false })])).toThrow(
      'El programa "Programa c" está desactivado.',
    );
    expect(() => ask(['x'])).toThrow(BadRequestException);
  });

  it('uno desactivado que el médico ya tenía se le conserva', () => {
    expect(ask(['c'], [item('c', { isActive: false })], ['c'])).toHaveLength(1);
  });

  it('las especialidades hablan en femenino', () => {
    expect(SPECIALTY_LABELS.inactive('Pediatría')).toBe(
      'La especialidad "Pediatría" está desactivada.',
    );
  });

  it('vigentes: activos y del servicio actual del médico', () => {
    const items = [
      item('a'),
      item('b', { isActive: false }),
      item('c', { serviceId: 's2' }),
    ];
    expect(currentFor('s1', items).map((p) => p.id)).toEqual(['a']);
  });

  it('la diferencia no toca las filas que se quedan', () => {
    expect(assignmentDiff(['a', 'b'], ['b', 'c'])).toEqual({
      remove: ['a'],
      add: ['c'],
    });
  });
});
