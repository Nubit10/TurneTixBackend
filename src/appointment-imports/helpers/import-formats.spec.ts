import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';
import { parseFormat } from '../dto/import-format.dto';
import {
  DateOrder,
  NameOrder,
  ReportFormat,
} from '../interfaces/import-format';
import { decideRow, matchRows, planMoves, whoOf } from './load-plan';
import { nameFromParts, orderedName } from './person-name';
import { NEW_FORMAT, readSheet } from './report-file';
import { describeUnknown, formatProblem } from './report-format';

// Nombres inventados: el archivo real tiene datos de pacientes y no se copia.
const TZ = 'America/Bogota';
const KUBAPP = [
  'Fecha Cita',
  'Profesional',
  'Hora',
  'Nombre Beneficiario',
  'Nombre Especialidad',
  'CONSULTORIO',
];
const row = (
  time: unknown,
  patient = 'PEREZ GOMEZ LAZARO DE JESUS',
  date = '05/01/2027',
) => [date, 'RUIZ DIAZ ANA MARIA', time, patient, 'CARDIOLOGÍA', 1];

const last = (text: string) => orderedName(text, NameOrder.LAST_NAME_FIRST);

describe('Nombres y apellidos (SPEC-49, regla 7)', () => {
  it('apellidos primero → nombres y apellidos, con los nombres aparte', () => {
    expect(last('PEREZ GOMEZ LAZARO DE JESUS')).toEqual({
      full: 'LAZARO DE JESUS PEREZ GOMEZ',
      first: 'LAZARO DE JESUS',
    });
    expect(last('PEREZ GOMEZ ANA')).toEqual({
      full: 'ANA PEREZ GOMEZ',
      first: 'ANA',
    });
    expect(last('PEREZ  ANA ')).toEqual({ full: 'ANA PEREZ', first: 'ANA' });
    expect(last('DE LA HOZ PEREZ ANA').full).toBe('ANA DE LA HOZ PEREZ');
    expect(last('SAN MARTIN PEREZ ANA')).toEqual({
      full: 'ANA SAN MARTIN PEREZ',
      first: 'ANA',
    });
    expect(last('SANTA GOMEZ JUAN LUIS').full).toBe('JUAN LUIS SANTA GOMEZ');
    expect(last('PEREZ, ANA MARIA')).toEqual({
      full: 'ANA MARIA PEREZ',
      first: 'ANA MARIA',
    });
    expect(last('ANA')).toEqual({ full: 'ANA', first: null });
    expect(last('PEREZ DE')).toEqual({ full: 'PEREZ DE', first: null });
    expect(last('')).toEqual({ full: '', first: null });
  });

  it('nombres primero se deja igual; en dos columnas no hay duda', () => {
    expect(orderedName('ANA  PEREZ', NameOrder.FIRST_NAME_FIRST)).toEqual({
      full: 'ANA PEREZ',
      first: null,
    });
    expect(nameFromParts(' ANA MARIA ', 'PEREZ')).toEqual({
      full: 'ANA MARIA PEREZ',
      first: 'ANA MARIA',
    });
  });
});

describe('Kubapp (SPEC-49, regla 3)', () => {
  it('lee la cita sin documento, sin especialidad, sin consultorio y con `*`', () => {
    const read = readSheet([KUBAPP, row('07:00'), row('07:15*')], TZ);
    expect(read.errors).toEqual([]);
    expect(read.format).toEqual({ name: 'Kubapp', source: 'builtin' });
    expect(read.dates).toEqual(['2027-01-05']);
    expect(read.rows[1]).toMatchObject({
      row: 3,
      patientDocument: null,
      patientName: 'LAZARO DE JESUS PEREZ GOMEZ',
      patientFirstName: 'LAZARO DE JESUS',
      professional: {
        key: 'RUIZ DIAZ ANA MARIA',
        name: 'ANA MARIA RUIZ DIAZ',
        written: 'RUIZ DIAZ ANA MARIA',
      },
      office: null,
      service: null,
    });
    // 07:15 en Bogotá = 12:15 UTC.
    expect(read.rows[1].startsAt.toISOString()).toBe(
      '2027-01-05T12:15:00.000Z',
    );
  });

  it('si algún día trae el documento, lo usa', () => {
    const read = readSheet(
      [
        [...KUBAPP, 'No. Identificación'],
        [...row('07:00'), 'CC 1.234.567'],
        [...row('07:05'), ''],
      ],
      TZ,
    );
    expect(read.rows.map((r) => r.patientDocument)).toEqual(['1234567', null]);
  });

  it('una fila mala no tumba las demás', () => {
    const read = readSheet(
      [KUBAPP, row(''), row('07:05', ''), row('07:10', 'X Y', '31/02/2027')],
      TZ,
    );
    expect(read.rows).toEqual([]);
    expect(read.errors.map((e) => e.reason)).toEqual([
      'Falta la hora de la cita.',
      'Falta el nombre del paciente.',
      expect.stringContaining('no existe en el calendario'),
    ]);
  });
});

const CLIENT = [
  'Día',
  'Turno desde',
  'Médico tratante',
  'Nombres',
  'Apellidos',
];
const format = (over: Partial<ReportFormat> = {}): ReportFormat => ({
  name: 'Sede norte',
  columns: {
    date: 'dia',
    time: 'TURNO DESDE',
    professional: 'Medico tratante',
    patientFirstName: 'Nombres',
    patientLastName: 'Apellidos',
  },
  dateOrder: DateOrder.MDY,
  nameOrder: NameOrder.FIRST_NAME_FIRST,
  ...over,
});

describe('Formatos del negocio (SPEC-49, reglas 1, 2 y 6)', () => {
  const matrix = [
    ['Clínica X'],
    CLIENT,
    ['01/13/2027', '2:30 p. m.', 'Dr. Luis Diaz', 'Ana María', 'Pérez'],
  ];

  it('desconocido: no se carga; columnas con ejemplos y una propuesta', () => {
    const read = readSheet(matrix, TZ);
    expect(read.rows).toEqual([]);
    expect(read.errors[0].reason).toBe(NEW_FORMAT);
    expect(read.unknown?.columns[0]).toEqual({
      header: 'Día',
      samples: ['01/13/2027'],
    });
    expect(read.unknown?.suggested).toEqual({
      columns: {
        date: 'Día',
        professional: 'Médico tratante',
        patientFirstName: 'Nombres',
        patientLastName: 'Apellidos',
      },
      dateOrder: 'MDY',
      nameOrder: 'FIRST_NAME_FIRST',
    });
  });

  it('guardado: los títulos se comparan sin tildes ni mayúsculas', () => {
    const read = readSheet(matrix, TZ, { saved: [format()] });
    expect(read.format).toEqual({ name: 'Sede norte', source: 'saved' });
    expect(read.rows[0]).toMatchObject({
      row: 3,
      date: '2027-01-13',
      patientName: 'Ana María Pérez',
      patientFirstName: 'Ana María',
    });
    expect(read.rows[0].startsAt.toISOString()).toBe(
      '2027-01-13T19:30:00.000Z',
    );
  });

  it('el guardado gana a los conocidos, y el que más columnas casa', () => {
    const base = {
      date: 'Fecha Cita',
      professional: 'Profesional',
      patientName: 'Nombre Beneficiario',
    };
    const less = format({ name: 'menos', columns: { ...base, time: 'Hora' } });
    const more = format({
      name: 'más',
      columns: { ...base, time: 'Hora', procedure: 'Nombre Especialidad' },
    });
    const read = readSheet([KUBAPP, row('07:00')], TZ, { saved: [less, more] });
    expect(read.format?.name).toBe('más');
  });

  it('el elegido se usa solo a él; si el archivo no lo trae, lo dice', () => {
    const read = readSheet([KUBAPP, row('07:00')], TZ, { chosen: format() });
    expect(read.unknown).toBeUndefined();
    expect(read.errors[0].reason).toContain('no trae las columnas elegidas');
  });

  it('fecha y hora en la misma celda, escrita o de Excel', () => {
    const one = format({
      columns: {
        date: 'Fecha',
        professional: 'Medico',
        patientName: 'Usuario',
      },
      dateOrder: DateOrder.DMY,
    });
    const read = readSheet(
      [
        ['Fecha', 'Medico', 'Usuario'],
        ['05-01-2027 07:20', 'Ana', 'Luis Diaz'],
        [new Date(Date.UTC(2027, 0, 5, 8, 40)), 'Ana', 'Eva Rios'],
        [new Date(Date.UTC(2027, 0, 5)), 'Ana', 'Sin Hora'],
      ],
      TZ,
      { saved: [one] },
    );
    expect(read.rows.map((r) => r.startsAt.toISOString())).toEqual([
      '2027-01-05T12:20:00.000Z',
      '2027-01-05T13:40:00.000Z',
    ]);
    expect(read.errors[0]).toMatchObject({
      row: 4,
      reason: 'Falta la hora de la cita.',
    });
  });

  it('Salud Plus sigue igual, aunque le falten columnas', () => {
    const header = ['Fecha', 'Hora', 'Documento', 'Nombre Paciente'];
    const ok = readSheet(
      [
        [...header, 'Nombre prof.', 'Consultorio'],
        ['08/12/2026', '7:00', '123', 'ANA', 'DR X', 'CONS 01'],
      ],
      TZ,
    );
    expect(ok.format?.name).toBe('Salud Plus');
    expect(ok.rows[0].office?.name).toBe('CONS 01');
    expect(ok.rows[0].service?.name).toBe('Consulta externa');
    const missing = readSheet([['Documento', 'Paciente', 'Nombre prof.']], TZ);
    expect(missing.errors[0].reason).toContain('le faltan columnas');
    expect(missing.unknown).toBeUndefined();
  });

  it('lo que no es una tabla no se pregunta', () => {
    expect(describeUnknown([['hola'], ['a', 'b']])).toBeNull();
    expect(readSheet([['hola']], TZ).errors[0].reason).toContain(
      'No se encontró la tabla',
    );
  });

  it('la fecha de nacimiento no se propone como la de la cita', () => {
    const unknown = describeUnknown([
      ['Fecha nacimiento', 'Fecha', 'Médico', 'Paciente', 'Nombre EPS'],
    ]);
    expect(unknown?.suggested.columns).toEqual({
      date: 'Fecha',
      professional: 'Médico',
      patientName: 'Paciente',
    });
  });
});

describe('Guardar un formato', () => {
  it('dice qué le falta', () => {
    expect(formatProblem(format())).toBeNull();
    expect(formatProblem(format({ name: 'kubapp' }))).toContain('del sistema');
    const { date, ...withoutDate } = format().columns;
    expect(date).toBeDefined();
    expect(formatProblem(format({ columns: withoutDate }))).toContain('fecha');
    const base = { date: 'a', professional: 'b' };
    expect(
      formatProblem(format({ columns: { ...base, patientFirstName: 'c' } })),
    ).toContain('nombre del paciente');
    expect(
      formatProblem(format({ columns: { ...base, patientName: 'B' } })),
    ).toContain('dos datos');
  });

  it('el JSON del multipart se valida como un DTO', () => {
    expect(parseFormat(undefined)).toBeUndefined();
    expect(parseFormat(JSON.stringify(format()))).toEqual(format());
    const text = (value: object) => JSON.stringify(value);
    expect(() => parseFormat('{no')).toThrow('no se entiende');
    expect(() => parseFormat(text({ ...format(), otro: 1 }))).toThrow();
    expect(() =>
      parseFormat(
        text({ ...format(), columns: { ...format().columns, office: 'x' } }),
      ),
    ).toThrow();
    expect(() => parseFormat(text({ ...format(), dateOrder: 'X' }))).toThrow();
    expect(parseFormat(text(format({ name: ' Sede   norte ' })))?.name).toBe(
      'Sede norte',
    );
    // La vista previa no pide nombre.
    const { name, ...nameless } = format();
    expect(name).toBeDefined();
    expect(parseFormat(text(nameless), 'Vista previa')?.name).toBe(
      'Vista previa',
    );
    expect(() => parseFormat(text(nameless))).toThrow();
  });
});

describe('Citas sin documento y citas movidas (reglas 13, 14 y 17)', () => {
  it('sin documento, la persona es su nombre', () => {
    const who = (patientDocument: string | null, patientName: string) =>
      whoOf({ patientDocument, patientName });
    expect(who('123', 'ANA')).toBe('123');
    expect(who(null, 'José  Pérez')).toBe(who(null, 'JOSE PEREZ'));
    expect(who(null, 'ANA')).not.toBe(who('ANA', ''));
  });

  it('por el nombre solo busca lo que nadie reclamó', () => {
    const a = { id: 'a' };
    const index = {
      byProfessional: new Map([['x', a]]),
      reassignedByPatient: new Map<string, { id: string }>(),
      byName: new Map([['n', a]]),
    };
    const named = { ofAppointment: 'z', ofPatient: 'p', ofName: 'n' };
    expect(matchRows(index, [named])).toEqual([a]);
    expect(matchRows(index, [named, named])).toEqual([a, undefined]);
    expect(
      matchRows(index, [named, { ofAppointment: 'x', ofPatient: 'p' }]),
    ).toEqual([undefined, a]);
  });

  it('completa el documento que faltaba y no borra lo que el archivo no trae', () => {
    const stored = {
      id: 'a1',
      status: AppointmentStatus.SCHEDULED,
      reassigned: false,
      patientName: 'ANA PEREZ',
      patientFirstName: 'ANA',
      patientDocument: null as string | null,
      documentType: 'CC',
      procedure: 'P',
      cups: '1',
      serviceId: 's1',
    };
    const data = { patientName: 'ANA PEREZ', serviceId: 's1' };
    expect(
      decideRow({
        row: { ...data, patientDocument: '9' },
        seen: false,
        stored,
      }),
    ).toEqual({ action: 'update', id: 'a1', data: { patientDocument: '9' } });
    expect(
      decideRow({
        row: { ...data, patientDocument: null },
        seen: false,
        stored: { ...stored, patientDocument: '9' },
      }),
    ).toEqual({ action: 'skip', reason: 'unchanged' });
    // Otro nombre sin nombres aparte: los de antes ya no valen.
    expect(
      decideRow({ row: { ...data, patientName: 'EVA' }, seen: false, stored }),
    ).toMatchObject({ data: { patientName: 'EVA', patientFirstName: null } });
  });

  it('se mueve solo si le falta una y le sobra una', () => {
    const one = (value: string, person: string) => ({ value, person });
    expect([
      ...planMoves([one('s1', 'ana'), one('s2', 'eva')], [one('r1', 'ana')]),
    ]).toEqual([['r1', 's1']]);
    expect(
      planMoves([one('s1', 'ana'), one('s2', 'ana')], [one('r1', 'ana')]).size,
    ).toBe(0);
    expect(
      planMoves([one('s1', 'ana')], [one('r1', 'ana'), one('r2', 'ana')]).size,
    ).toBe(0);
  });
});
