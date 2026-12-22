import {
  cleanConfig,
  ConfigProblem,
  isDue,
  missingSecret,
} from './connector-config';
import {
  fillTemplate,
  formatDate,
  looksBroken,
  mapItem,
  maskedPreview,
  parseDate,
  parseTime,
  readPath,
} from './connector-mapping';

const TZ = 'America/Bogota';

const base = () => ({
  integrationId: '11111111-1111-4111-8111-111111111111',
  auth: { type: 'bearer' },
  secrets: { token: 'abc' },
  request: { url: 'https://his.example.com/citas?fecha={{date}}' },
  mapping: {
    listPath: '$.data.citas',
    fields: {
      externalId: '$.idCita',
      patientDocument: '$.paciente.documento',
      patientName: '$.paciente.nombre',
      professionalKey: '$.medico.codigo',
      date: '$.fecha',
      time: '$.hora',
      status: '$.estado',
    },
    statusMap: { anulada: 'CANCELLED', borrador: 'IGNORE' },
  },
});

describe('Conector (SPEC-34): configuración', () => {
  it('limpia una configuración válida con sus valores por defecto', () => {
    const { config, secrets } = cleanConfig(base());
    expect(config.isActive).toBe(false);
    expect(config.request!.method).toBe('GET');
    expect(config.request!.pagination).toEqual({
      type: 'none',
      startAt: 0,
      cursorPath: null,
      maxPages: 1,
    });
    expect(config.mapping!.dateFormat).toBe('YYYY-MM-DD');
    expect(config.mapping!.statusMap).toEqual({
      ANULADA: 'CANCELLED',
      BORRADOR: 'IGNORE',
    });
    expect(config.schedule).toEqual({
      everyMinutes: 10,
      from: '06:00',
      to: '20:00',
      days: 'today',
    });
    expect(secrets).toEqual({ token: 'abc' });
  });

  it('un campo que no existe es un 400 con su nombre', () => {
    const body = { ...base(), extra: 1 };
    expect(() => cleanConfig(body)).toThrow(ConfigProblem);
    try {
      cleanConfig({ ...base(), request: { url: 'https://x.com', foo: 1 } });
    } catch (e) {
      expect((e as ConfigProblem).field).toBe('request.foo');
    }
  });

  it('rutas JSON, URL, hora y paginación se validan', () => {
    const bad = (
      patch: (b: ReturnType<typeof base>) => void,
      field: string,
    ) => {
      const b = base();
      patch(b);
      try {
        cleanConfig(b);
        throw new Error('no falló');
      } catch (e) {
        expect((e as ConfigProblem).field).toBe(field);
      }
    };
    bad((b) => (b.mapping.listPath = 'data.citas'), 'mapping.listPath');
    bad((b) => (b.request.url = 'ftp://x.com'), 'request.url');
    bad((b) => (b.request.url = 'https://u:p@x.com'), 'request.url');
    bad(
      (b) => Object.assign(b, { schedule: { from: '18:00', to: '07:00' } }),
      'schedule.to',
    );
    bad(
      (b) => Object.assign(b.request, { pagination: { type: 'page' } }),
      'request.url',
    );
    bad(
      (b) => delete (b.mapping.fields as Record<string, unknown>).time,
      'mapping.fields.time',
    );
  });

  it('con fecha ISO la hora es opcional', () => {
    const b = base();
    delete (b.mapping.fields as Record<string, unknown>).time;
    Object.assign(b.mapping, { dateFormat: 'ISO' });
    expect(cleanConfig(b).config.mapping!.fields.time).toBeNull();
  });

  it('cada credencial pide su secreto', () => {
    expect(
      missingSecret({ adapter: 'generic', auth: { type: 'bearer' } }, {}),
    ).toBe('secrets.token');
    expect(
      missingSecret(
        { adapter: 'generic', auth: { type: 'login' } },
        { password: 'x' },
      ),
    ).toBeNull();
    expect(
      missingSecret({ adapter: 'generic', auth: { type: 'none' } }, {}),
    ).toBeNull();
  });

  it('calendario: dentro de horario y cada N minutos', () => {
    const s = {
      everyMinutes: 10,
      from: '06:00',
      to: '20:00',
      days: 'today' as const,
    };
    const now = Date.parse('2026-12-13T15:00:00Z');
    expect(isDue(s, '05:59', null, now)).toBe(false);
    expect(isDue(s, '10:00', null, now)).toBe(true);
    expect(isDue(s, '10:00', new Date(now - 5 * 60_000), now)).toBe(false);
    expect(isDue(s, '10:00', new Date(now - 10 * 60_000), now)).toBe(true);
  });
});

describe('Conector (SPEC-34): lectura', () => {
  it('rutas JSON', () => {
    const doc = { data: { citas: [{ id: 7 }] } };
    expect(readPath(doc, '$.data.citas[0].id')).toBe(7);
    expect(readPath(doc, '$.data.nada.x')).toBeUndefined();
    expect(readPath(doc, '$')).toBe(doc);
  });

  it('plantillas: codificadas en la URL, escapadas en JSON', () => {
    expect(
      fillTemplate(
        'a?d={{date}}&s={{site}}',
        { date: '2026-12-13', site: 'a b' },
        'url',
      ),
    ).toBe('a?d=2026-12-13&s=a%20b');
    expect(
      fillTemplate('{"u":"{{username}}"}', { username: 'a"b' }, 'json'),
    ).toBe('{"u":"a\\"b"}');
    expect(fillTemplate('{{otra}}', {}, 'raw')).toBe('{{otra}}');
  });

  it('fechas en varios formatos', () => {
    expect(parseDate('13/12/2026', 'DD/MM/YYYY', TZ)?.date).toBe('2026-12-13');
    expect(parseDate('12/13/2026', 'MM/DD/YYYY', TZ)?.date).toBe('2026-12-13');
    expect(parseDate(20261213, 'YYYYMMDD', TZ)?.date).toBe('2026-12-13');
    expect(parseDate('31/02/2026', 'DD/MM/YYYY', TZ)).toBeNull();
    expect(parseDate('2026-12-13T09:20:00', 'ISO', TZ)).toEqual({
      date: '2026-12-13',
      time: '09:20',
    });
    // 03:00 UTC del 14 = 22:00 del 13 en Bogotá.
    expect(parseDate('2026-12-14T03:00:00Z', 'ISO', TZ)).toEqual({
      date: '2026-12-13',
      time: '22:00',
    });
    expect(formatDate('2026-12-03', 'DD/MM/YYYY')).toBe('03/12/2026');
  });

  it('horas de 24 y de 12', () => {
    expect(parseTime('9:05')).toBe('09:05');
    expect(parseTime('09:05:30')).toBe('09:05');
    expect(parseTime('2:30 PM')).toBe('14:30');
    expect(parseTime('12:10 a. m.')).toBe('00:10');
    expect(parseTime('25:00')).toBeNull();
  });

  it('una cita → upsert; anulada, ignorada y con errores', () => {
    const mapping = cleanConfig(base()).config.mapping!;
    const cita = {
      idCita: 991,
      paciente: { documento: '1067890123', nombre: 'Ana Pérez' },
      medico: { codigo: 'MED-1' },
      fecha: '2026-12-13',
      hora: '9:20',
      estado: 'Activa',
    };
    expect(mapItem(cita, 0, mapping, TZ)).toEqual({
      kind: 'ok',
      item: {
        externalId: '991',
        patient: { document: '1067890123', name: 'Ana Pérez' },
        professionalKey: 'MED-1',
        date: '2026-12-13',
        time: '09:20',
      },
    });
    const anulada = mapItem({ ...cita, estado: 'anulada' }, 0, mapping, TZ);
    expect(anulada.kind === 'ok' && anulada.item.status).toBe('CANCELLED');
    expect(mapItem({ ...cita, estado: 'BORRADOR' }, 0, mapping, TZ)).toEqual({
      kind: 'ignored',
      externalId: '991',
    });
    const sinMedico = mapItem({ ...cita, medico: {} }, 3, mapping, TZ);
    expect(sinMedico).toEqual({
      kind: 'error',
      error: {
        index: 3,
        externalId: '991',
        field: 'professionalKey',
        message: 'No trae la clave del profesional.',
      },
    });
    expect(mapItem({ ...cita, hora: 'mañana' }, 0, mapping, TZ).kind).toBe(
      'error',
    );
  });

  it('vista previa con el paciente tapado', () => {
    const p = maskedPreview({
      externalId: '1',
      patient: { document: '1067890123', name: 'Ana Pérez' },
      professionalKey: 'M',
      date: '2026-12-13',
      time: '09:00',
    });
    expect(p.patient).toEqual({ document: '10******23', name: 'A*** P***' });
  });

  it('regla 3: más de la mitad desapareciendo es respuesta rota', () => {
    expect(looksBroken(0, 0)).toBe(false);
    expect(looksBroken(10, 5)).toBe(false);
    expect(looksBroken(10, 6)).toBe(true);
    expect(looksBroken(300, 300)).toBe(true);
  });
});
