import {
  effectiveNumber,
  numberFromName,
  officeLabel,
  officeOnScreen,
} from './office-number';

// Ejemplos de `tests/numero-consultorio.test.mjs` del monolito.
const EXAMPLES: [string, number | null][] = [
  ['CONS 01- CONSULTA EXTERNA', 1],
  ['CONSL 01 _CRONICOS', 1],
  ['CONSUL 02', 2],
  ['CONSULTORIO 3 MEDICINA', 3],
  ['CONS.3', 3],
  ['Consultorio #4', 4],
  ['CONSULTORIO N° 5', 5],
  ['CONS SIM 06', 6],
  ['CONS 07-ODONTOLOGIA PYM', 7],
  ['PEDIATRIA 1', 1],
  ['CONSULTA EXTERNA 101', 101],
  ['FISIOTERAPIA', null],
  ['CONSULTA EXTERNA', null],
  // Correcciones de QA
  ['CONS 05 2DO PISO', 5],
  ['CONSULTORIO 3 1ER PISO', 3],
  ['PEDIATRIA 3RA PLANTA', null],
  ['CONS 2° PISO', null],
  ['SALA 4TO', null],
  ['CONS 01 SALA 2', 1],
  ['CONS 1 2024', 1],
  ['SALA 1 CAMA 2', null],
  ['CONS 3 PISO 2', 3],
  ['PEDIATRIA PISO 2', null],
  ['CONSULTORIO PLANTA 1 N° 4', 4],
];

describe('Número del consultorio (SPEC-04, C7 y C10)', () => {
  it.each(EXAMPLES)('"%s" → %p', (name, number) => {
    expect(numberFromName(name)).toBe(number);
  });

  it('dos veces el mismo número no es ambiguo', () => {
    expect(numberFromName('CONS 02 - SALA 02')).toBe(2);
  });

  it('el número puesto a mano manda siempre sobre el del nombre', () => {
    expect(effectiveNumber({ name: 'CONS 01', number: 8 })).toBe(8);
    expect(effectiveNumber({ name: 'CONS 01', number: null })).toBe(1);
    expect(effectiveNumber({ name: 'FISIOTERAPIA' })).toBeNull();
  });

  it('el médico lee "Consultorio N"; sin número, el nombre', () => {
    expect(officeLabel({ name: 'CONSL 01 _CRONICOS' })).toBe('Consultorio 1');
    expect(officeLabel({ name: 'FISIOTERAPIA' })).toBe('FISIOTERAPIA');
    expect(officeLabel({ name: 'CONS 01', number: 9 })).toBe('Consultorio 9');
  });

  it('SPEC-43: el nombre en pantalla manda y quita el número', () => {
    const office = { name: 'CONS 05 - OBSTETRICIA', number: 7 };
    const named = { ...office, screenName: 'Obstetricia' };
    expect(officeOnScreen(named)).toEqual({
      name: 'Obstetricia',
      number: null,
    });
    expect(officeLabel(named)).toBe('Obstetricia');
    // El personal y la carga siguen con el suyo.
    expect(effectiveNumber(named)).toBe(7);
    expect(officeOnScreen({ ...office, screenName: null })).toEqual({
      name: 'CONS 05 - OBSTETRICIA',
      number: 7,
    });
  });
});
