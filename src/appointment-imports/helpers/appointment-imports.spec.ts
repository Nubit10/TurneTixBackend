import { AppointmentStatus } from '../../appointments/interfaces/appointment-status';
import { Shift } from '../../professionals/interfaces/shift';
import {
  mostRepeated,
  periodDays,
  usualShift,
} from '../../professionals/helpers/usual-shift';
import { importResult, writtenDay, writtenList } from './import-result';
import { decideRow, matchRows, StoredAppointment } from './load-plan';
import { limitProblem, purgeSummary, retentionLimit } from './purge';
import {
  comparableName,
  decideService,
  freeName,
  manualOfficeNamed,
  matchOnLoad,
} from './report-catalog';
import {
  MAX_XLSX_BYTES,
  readMatrix,
  readReportFile,
  readXml,
} from './report-file';
import {
  errorsToStore,
  isRowError,
  keyOf,
  normalizeDate,
  normalizeTime,
  parseRow,
  serviceOfAppointment,
} from './report-row';

const TZ = 'America/Bogota';

const detail = (attrs: Record<string, string>) =>
  `<Detalles ${Object.entries(attrs)
    .map(([k, v]) => `${k}="${v}"`)
    .join(' ')} />`;

const GOOD = {
  fecha_inicio: '08/12/2026',
  hora_inicio: '07:30',
  tipo_documento: 'CC',
  numero_documento1: '1.234.567',
  nombre_paciente: 'JUAN  PEREZ',
  cusp: '890201',
  NombreProcedimiento: 'CONSULTA MEDICINA GENERAL',
  descripcion_consultorio: 'CONS 07 - CONSULTA EXTERNA',
  nombre_profesional: 'YENNY  CORTES ',
};

describe('Fila del reporte (fila-reporte, fechas-del-reporte)', () => {
  it('fecha DD/MM/AAAA o AAAA-MM-DD, comprobada contra el calendario', () => {
    expect(normalizeDate('8/12/2026')).toBe('2026-12-08');
    expect(normalizeDate('2026-12-08')).toBe('2026-12-08');
    expect(normalizeDate('31/02/2026')).toBeNull();
    expect(normalizeDate('29/02/2027')).toBeNull();
    expect(normalizeDate('29/02/2028')).toBe('2028-02-29');
    // Celda de fecha de Excel: tal cual, sin correrla de día.
    expect(normalizeDate(new Date(Date.UTC(2026, 11, 8)))).toBe('2026-12-08');
  });

  it('hora H:MM, HH:MM, HH:MM:SS o de 12 horas; los signos se descartan', () => {
    expect(normalizeTime('7:00')).toBe('07:00');
    expect(normalizeTime('07:00:00')).toBe('07:00');
    expect(normalizeTime('24:00')).toBeNull();
    // SPEC-49: el `*` no significa nada y no rechaza la cita.
    expect(normalizeTime('07:15*')).toBe('07:15');
    expect(normalizeTime(' *8:40 ')).toBe('08:40');
    expect(normalizeTime('7:00 a. m.')).toBe('07:00');
    expect(normalizeTime('2:30 PM')).toBe('14:30');
    expect(normalizeTime('12:00 am')).toBe('00:00');
    expect(normalizeTime('12:10 p.m.')).toBe('12:10');
    expect(normalizeTime('13:00 a.m.')).toBeNull();
    expect(normalizeTime('07:15 X')).toBeNull();
    expect(normalizeTime('mañana')).toBeNull();
    expect(normalizeTime(0.3125)).toBe('07:30');
    expect(normalizeTime(new Date(Date.UTC(1899, 11, 30, 14, 15)))).toBe(
      '14:15',
    );
  });

  it('documento solo con dígitos y médico con espacios de sobra = uno solo', () => {
    const row = parseRow(
      1,
      {
        date: GOOD.fecha_inicio,
        time: GOOD.hora_inicio,
        documentType: 'CC',
        document: GOOD.numero_documento1,
        patientName: GOOD.nombre_paciente,
        cups: '',
        procedure: '',
        office: '',
        professional: GOOD.nombre_profesional,
      },
      TZ,
    );
    if (isRowError(row)) throw new Error(row.reason);
    expect(row.patientDocument).toBe('1234567');
    expect(row.patientName).toBe('JUAN PEREZ');
    expect(row.professional.key).toBe('YENNY CORTES');
    expect(row.office).toBeNull();
    expect(row.cups).toBeNull();
    // 07:30 en Bogotá = 12:30 UTC.
    expect(row.startsAt.toISOString()).toBe('2026-12-08T12:30:00.000Z');
    expect(keyOf('Odontología  ')).toBe('ODONTOLOGIA');
  });

  it('una fila incompleta devuelve su motivo; el nombre del paciente no se guarda', () => {
    const missingTime = parseRow(3, { ...rawOf(GOOD), time: '' }, TZ);
    expect(missingTime).toEqual({
      row: 3,
      patient: 'JUAN PEREZ',
      reason: 'Falta la hora de la cita.',
    });
    const noName = parseRow(4, { ...rawOf(GOOD), patientName: '' }, TZ);
    expect(isRowError(noName) && noName.reason).toContain('1234567');
    expect(errorsToStore([noName as never, missingTime as never])).toEqual([
      { row: 4, reason: 'Falta el nombre del paciente.' },
      { row: 3, reason: 'Falta la hora de la cita.' },
    ]);
    const badDate = parseRow(5, { ...rawOf(GOOD), date: '31/02/2026' }, TZ);
    expect(isRowError(badDate) && badDate.reason).toContain('DD/MM/AAAA');
  });

  it('servicio: manda el consultorio; si no, el procedimiento; si nada, consulta externa', () => {
    expect(serviceOfAppointment('CONSULTA', 'CONS 01- ODONTOLOGIA').key).toBe(
      'ODONTOLOGIA',
    );
    expect(serviceOfAppointment('ODONTOLOGÍA GENERAL', 'CONS 02').key).toBe(
      'ODONTOLOGIA',
    );
    expect(
      serviceOfAppointment('ODONTOLOGIA', 'CONS 03 - CONSULTA EXTERNA').key,
    ).toBe('CONSULTA EXTERNA');
    expect(serviceOfAppointment('', '').key).toBe('CONSULTA EXTERNA');
  });
});

function rawOf(a: typeof GOOD) {
  return {
    date: a.fecha_inicio,
    time: a.hora_inicio,
    documentType: a.tipo_documento,
    document: a.numero_documento1,
    patientName: a.nombre_paciente,
    cups: a.cusp,
    procedure: a.NombreProcedimiento,
    office: a.descripcion_consultorio,
    professional: a.nombre_profesional,
  };
}

describe('Archivo del reporte (carga-*, tope-del-excel)', () => {
  it('XML: lee los atributos de cada <Detalles>, decodifica entidades y separa las malas', () => {
    const xml = `<?xml version="1.0"?><Reporte>${detail({ ...GOOD, nombre_paciente: 'MAR&#xCD;A L&#211;PEZ' })}${detail({ ...GOOD, numero_documento1: '99', hora_inicio: '' })}</Reporte>`;
    const read = readXml(xml, TZ);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0].patientName).toBe('MARÍA LÓPEZ');
    expect(read.errors).toEqual([
      { row: 2, patient: 'JUAN PEREZ', reason: 'Falta la hora de la cita.' },
    ]);
    expect(read.dates).toEqual(['2026-12-08']);
  });

  it('XML sin <Detalles> → no es el reporte', () => {
    const read = readXml('<Otro></Otro>', TZ);
    expect(read.rows).toHaveLength(0);
    expect(read.errors[0].reason).toContain('<Detalles>');
  });

  it('hoja: el encabezado se busca, "Fecha creación" no gana a "Fecha"', () => {
    const matrix = [
      ['REPORTE DE CITAS ASIGNADAS'],
      [],
      ['Hospital'],
      [
        'Fecha creación',
        'Fecha',
        'Hora',
        'Tipo',
        'Documento',
        'Nombre Paciente',
        'Nombre prof.',
        'Consultorio',
      ],
      [
        '01/12/2026',
        '08/12/2026',
        '7:00',
        'CC',
        '123',
        'ANA',
        'DR X',
        'CONS 01',
      ],
      [],
    ];
    const read = readMatrix(matrix, TZ);
    expect(read.errors).toEqual([]);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0].date).toBe('2026-12-08');
    expect(read.rows[0].row).toBe(5);
  });

  it('hoja sin columnas obligatorias → dice cuáles; sin encabezado → no se carga', () => {
    const missing = readMatrix([['Documento', 'Nombre Paciente', 'Fecha']], TZ);
    expect(missing.errors[0].reason).toBe(
      'Al reporte le faltan columnas: Hora, Nombre prof..',
    );
    expect(readMatrix([['a', 'b']], TZ).errors[0].reason).toContain(
      'encabezado',
    );
  });

  it('por el contenido: .xls viejo → motivo; Excel de más de 2 MB → sin abrirlo', async () => {
    const ole = new Uint8Array([
      0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
    ]);
    expect((await readReportFile(ole, TZ)).errors[0].reason).toContain(
      'Excel antiguo',
    );
    const big = new Uint8Array(MAX_XLSX_BYTES + 1);
    big[0] = 0x50;
    big[1] = 0x4b;
    expect((await readReportFile(big, TZ)).errors[0].reason).toContain('2 MB');
    const damaged = new Uint8Array([0x50, 0x4b, 1, 2, 3]);
    expect((await readReportFile(damaged, TZ)).errors[0].reason).toContain(
      'dañado',
    );
  });

  it('un XLSX de verdad se lee con exceljs', async () => {
    const { Workbook } = await import('exceljs');
    const book = new Workbook();
    const sheet = book.addWorksheet('Hoja1');
    sheet.addRow(['Reporte']);
    sheet.addRow([
      'Fecha',
      'Hora',
      'Documento',
      'Nombre Paciente',
      'Nombre prof.',
    ]);
    sheet.addRow(['08/12/2026', '07:15', '555', 'PEDRO', 'DRA LUZ']);
    const data = new Uint8Array(await book.xlsx.writeBuffer());
    const read = await readReportFile(data, TZ);
    expect(read.errors).toEqual([]);
    expect(read.rows[0].patientDocument).toBe('555');
  });
});

const stored = (over: Partial<StoredAppointment> = {}): StoredAppointment => ({
  id: 'a1',
  status: AppointmentStatus.SCHEDULED,
  reassigned: false,
  patientName: 'ANA',
  documentType: 'CC',
  procedure: 'P',
  cups: '1',
  serviceId: 's1',
  ...over,
});

describe('Plan de carga (plan-de-carga)', () => {
  const row = {
    patientName: 'ANA',
    documentType: 'CC',
    procedure: 'P',
    cups: '1',
    serviceId: 's1',
  };

  it('repetida en el archivo, nueva, ya llegó, igual o con cambios', () => {
    expect(decideRow({ row, seen: true, stored: stored() })).toEqual({
      action: 'skip',
      reason: 'repeatedInFile',
    });
    expect(decideRow({ row, seen: false })).toEqual({ action: 'create' });
    for (const status of [
      AppointmentStatus.ARRIVED,
      AppointmentStatus.ATTENDED,
      AppointmentStatus.CANCELLED,
    ])
      expect(
        decideRow({ row, seen: false, stored: stored({ status }) }),
      ).toEqual({ action: 'skip', reason: 'patientArrived' });
    expect(decideRow({ row, seen: false, stored: stored() })).toEqual({
      action: 'skip',
      reason: 'unchanged',
    });
    expect(
      decideRow({
        row: { ...row, patientName: 'ANA MARIA', serviceId: 's2' },
        seen: false,
        stored: stored(),
      }),
    ).toEqual({
      action: 'update',
      id: 'a1',
      data: { patientName: 'ANA MARIA', serviceId: 's2' },
    });
  });

  it('a la reasignada no se le revierte el servicio', () => {
    expect(
      decideRow({
        row: { ...row, serviceId: 's2' },
        seen: false,
        stored: stored({ reassigned: true }),
      }),
    ).toEqual({ action: 'skip', reason: 'unchanged' });
  });

  it('dos pasadas: la exacta gana; una fila con un tercero no se lleva la reasignada reclamada', () => {
    const reassigned = { id: 'r' };
    const index = {
      byProfessional: new Map([['exact', reassigned]]),
      reassignedByPatient: new Map([['patient', reassigned]]),
    };
    // La fila del tercero va ANTES que la exacta: igual no se la lleva.
    expect(
      matchRows(index, [
        { ofAppointment: 'third', ofPatient: 'patient' },
        { ofAppointment: 'exact', ofPatient: 'patient' },
      ]),
    ).toEqual([undefined, reassigned]);
    // Sin fila exacta, la primera que la busca se la queda; la segunda no.
    expect(
      matchRows(index, [
        { ofAppointment: 'x', ofPatient: 'patient' },
        { ofAppointment: 'y', ofPatient: 'patient' },
        null,
      ]),
    ).toEqual([reassigned, undefined, undefined]);
  });
});

describe('Catálogo del reporte (servicio-del-reporte, medico-creado-a-mano)', () => {
  const outpatient = {
    key: 'CONSULTA EXTERNA',
    name: 'Consulta externa',
  };
  const service = (over: object) => ({
    id: 'x',
    name: 'Otro',
    isActive: true,
    externalKey: null,
    ...over,
  });

  it('manda la clave; si no, adopta al que se llama igual (el activo primero); si no, crea', () => {
    expect(
      decideService(outpatient, [
        service({ id: 'k', externalKey: 'CONSULTA EXTERNA' }),
      ]),
    ).toEqual({ action: 'use', id: 'k' });
    expect(
      decideService(outpatient, [
        service({ id: 'off', name: 'CONSULTA  EXTERNA', isActive: false }),
        service({ id: 'best', name: 'consulta externa' }),
      ]),
    ).toEqual({ action: 'adopt', id: 'best' });
    expect(decideService(outpatient, [service({})])).toEqual({
      action: 'create',
    });
  });

  it('nombre libre con "(importado N)"', () => {
    const taken = new Set(['x', 'x (importado)']);
    expect(freeName('X', (n) => taken.has(n.toLowerCase()))).toBe(
      'X (importado 2)',
    );
  });

  it('médico manual: igual (con "Dra." y tildes) se une; parecido, dos iguales o desactivado no', () => {
    expect(comparableName('Dra. María  Gómez')).toBe('MARIA GOMEZ');
    const maria = { id: 'm', name: 'María Gómez', isActive: true };
    expect(matchOnLoad('DRA. MARIA GOMEZ', [maria])).toEqual({
      type: 'equal',
      professional: maria,
    });
    expect(matchOnLoad('MARIA GOMEZ RUIZ', [maria])?.type).toBe('similar');
    expect(
      matchOnLoad('MARIA GOMEZ', [maria, { ...maria, id: 'm2' }])?.type,
    ).toBe('similar');
    expect(matchOnLoad('MARIA GOMEZ', [{ ...maria, isActive: false }])).toEqual(
      {
        type: 'similar',
        professional: { ...maria, isActive: false },
        inactive: true,
      },
    );
    expect(matchOnLoad('PEDRO', [maria])).toBeNull();
  });
});

describe('Frase para el operador (resultado-de-carga)', () => {
  const base = {
    dates: ['2026-12-08'],
    created: 290,
    updated: 4,
    skipped: 0,
    professionals: 14,
    errors: [],
    hidden: { appointments: 0, professionals: [] },
    fixedOfficeKept: [],
    notMoved: [],
    joined: [],
    similar: [],
    format: { name: 'Salud Plus', source: 'builtin' as const },
    moved: 0,
    toConfigure: [],
    withoutRoom: [],
  };

  it('SPEC-49: las que se movieron y los médicos sin consultorio', () => {
    const r = importResult(
      {
        ...base,
        created: 0,
        updated: 0,
        moved: 2,
        format: { name: 'Sede norte', source: 'saved' },
        toConfigure: [
          { id: '1', name: 'ANA RUIZ' },
          { id: '2', name: 'LUIS DIAZ' },
        ],
        joined: [{ report: 'DRA MARIA', manual: 'María' }],
      },
      '2026-12-08',
    );
    expect(r.tone).toBe('success');
    expect(r.message).toContain('2 pacientes');
    expect(r.notices[0]).toBe(
      '2 citas cambiaron de hora o de día: se movieron, no se repitieron.',
    );
    expect(r.notices[1]).toContain('ANA RUIZ y LUIS DIAZ');
    expect(r.notices[2]).toContain('llegó en el archivo');
  });

  it('SPEC-62: dice a qué consultorios nuevos les falta la sala de espera', () => {
    const r = importResult(
      { ...base, withoutRoom: ['CONS 07', 'CONS 08'] },
      '2026-12-08',
    );
    expect(r.tone).toBe('success');
    expect(r.notices).toEqual([
      'Elige en Consultorios la sala de espera de: CONS 07 y CONS 08. Mientras tanto, sus llamados no salen en ningún televisor.',
    ]);
  });

  it('éxito, con problemas y nada', () => {
    expect(importResult(base, '2026-12-08')).toEqual({
      tone: 'success',
      title: 'Agenda cargada',
      message:
        'Agenda del martes 8 de diciembre cargada: 294 pacientes con 14 médicos.',
      hiddenNotice: null,
      notices: [],
    });
    const problems = importResult(
      { ...base, errors: [{ row: 2, reason: 'x' }] },
      '2026-12-08',
    );
    expect(problems.tone).toBe('with-problems');
    expect(problems.title).toBe('Agenda cargada con 1 problema');
    const nothing = importResult(
      { ...base, created: 0, updated: 0, errors: [{ row: 2, reason: 'x' }] },
      '2026-12-08',
    );
    expect(nothing.tone).toBe('nothing');
  });

  it('ocultas aparte; avisos neutros; día futuro', () => {
    const r = importResult(
      {
        ...base,
        dates: ['2026-12-09'],
        hidden: { appointments: 8, professionals: ['ANA', 'LUIS'] },
        joined: [{ report: 'DRA MARIA', manual: 'María' }],
      },
      '2026-12-08',
    );
    expect(r.hiddenNotice).toContain('8 citas se guardaron pero no se ven');
    expect(r.hiddenNotice).toContain('ANA y LUIS');
    expect(r.notices).toHaveLength(1);
    expect(r.message).toContain('Se verá ese día en la agenda.');
  });

  it('fechas y listas escritas', () => {
    expect(writtenDay('2027-01-04', '2026-12-08')).toBe(
      'lunes 4 de enero de 2027',
    );
    expect(writtenList(['a', 'b', 'c'])).toBe('a, b y c');
  });
});

describe('Jornada habitual (jornadas-automaticas)', () => {
  const hours = {
    morningStart: '07:00',
    morningEnd: '12:00',
    afternoonStart: '14:00',
    afternoonEnd: '18:00',
  };

  it('gana la que más días se repite; empate → día completo', () => {
    const days = new Map([
      ['2026-12-01', ['07:00', '08:00']],
      ['2026-12-02', ['09:00']],
    ]);
    expect(usualShift(days, hours)).toBe(Shift.MORNING);
    days.set('2026-12-03', ['15:00']);
    days.set('2026-12-04', ['16:00']);
    expect(usualShift(days, hours)).toBe(Shift.FULL_DAY);
    expect(usualShift(new Map(), hours)).toBeNull();
    expect(
      mostRepeated(
        new Map([
          [Shift.AFTERNOON, 3],
          [Shift.MORNING, 1],
        ]),
      ),
    ).toBe(Shift.AFTERNOON);
  });

  it('periodo: las dos fechas o ninguna; al revés o más de 366 días → motivo', () => {
    const today = '2026-12-08';
    const def = periodDays({}, today);
    expect('days' in def && def.days.length).toBe(30);
    expect('days' in def && def.days[29]).toBe(today);
    expect(periodDays({ from: '2026-12-01' }, today)).toEqual({
      problem: 'Indica las dos fechas del periodo, o ninguna.',
    });
    expect(
      'problem' in periodDays({ from: '2026-12-05', to: '2026-12-01' }, today),
    ).toBe(true);
    expect(
      'problem' in periodDays({ from: '2025-01-01', to: '2026-12-01' }, today),
    ).toBe(true);
  });
});

describe('Purga (purga-datos)', () => {
  it('hoy menos 6 meses, por meses', () => {
    expect(retentionLimit('2026-12-08')).toBe('2026-06-08');
    expect(retentionLimit('2026-08-31')).toBe('2026-03-03');
  });

  it('el límite tiene que ser un día pasado', () => {
    expect(limitProblem('2026-12-08', '2026-12-08')).toBe(
      'Hoy no se purga: es la agenda que se está atendiendo ahora mismo.',
    );
    expect(limitProblem('2026-12-09', '2026-12-08')).toContain('no ha pasado');
    expect(limitProblem('2026-02-30', '2026-12-08')).toBe(
      'La fecha límite no es válida.',
    );
    expect(limitProblem('2026-12-07', '2026-12-08')).toBeNull();
  });

  it('suma citas y turnos, y cada día una sola vez (SPEC-50)', () => {
    const before = '2026-06-08';
    const tickets = [
      { date: '2026-06-02', count: 2 },
      { date: '2026-06-05', count: 4 },
    ];
    expect(
      purgeSummary(
        before,
        [
          { date: '2026-06-01', count: 3 },
          { date: '2026-06-02', count: 1 },
        ],
        tickets,
      ),
    ).toEqual({ before, days: 3, appointments: 4, tickets: 6 });
    // Quien ya había purgado: solo quedan turnos, y sus días cuentan.
    expect(purgeSummary(before, [], tickets)).toEqual({
      before,
      days: 2,
      appointments: 0,
      tickets: 6,
    });
    expect(purgeSummary(before, [], [])).toEqual({
      before,
      days: 0,
      appointments: 0,
      tickets: 0,
    });
  });
});

describe('Consultorio creado a mano (SPEC-43, regla 7)', () => {
  const office = (over: object = {}) => ({
    id: 'o1',
    name: 'CONS 09 - Pediatría',
    isActive: true,
    externalKey: null as string | null,
    service: null as { isAdmissions: boolean } | null,
    ...over,
  });
  const key = keyOf('cons 09 -  PEDIATRIA');

  it('se reconoce por el nombre, sin tildes, mayúsculas ni espacios de más', () => {
    expect(manualOfficeNamed(key, [office()])?.id).toBe('o1');
    expect(manualOfficeNamed(keyOf('CONS 09'), [office()])).toBeNull();
  });

  it('no cuenta el que vino del reporte ni una ventanilla de admisión', () => {
    expect(
      manualOfficeNamed(key, [office({ externalKey: 'CONS 05' })]),
    ).toBeNull();
    expect(
      manualOfficeNamed(key, [office({ service: { isAdmissions: true } })]),
    ).toBeNull();
  });

  it('el activo primero; si solo hay uno desactivado, ese', () => {
    const off = office({ id: 'off', isActive: false });
    expect(manualOfficeNamed(key, [off, office()])?.id).toBe('o1');
    expect(manualOfficeNamed(key, [off])?.id).toBe('off');
  });
});
