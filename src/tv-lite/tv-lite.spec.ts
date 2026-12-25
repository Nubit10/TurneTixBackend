import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { Linter } from 'eslint';

const read = (name: string) =>
  readFileSync(join(__dirname, 'page', name), 'utf8');
const source = read('app.js');

interface Slot {
  ticketId: string | null;
  place: string;
  seat: string;
  serviceName: string;
  professionalName?: string | null;
  officeNumber: number | null;
  calledAt?: string;
  voiceId?: string;
  roomId?: string;
  documentLast4?: string;
}
interface Rules {
  placeOf(slot: Partial<Slot>): string;
  iconOf(slot: { icon?: string | null }): string;
  detailOf(slot: Partial<Slot>, columns: unknown[], offset: number): string;
  clock(ms: number, offset: number): string;
  compare(a: string, b: string): number;
  called(slots: Slot[]): Slot[];
  plan(
    count: number,
    width: number,
    height: number,
    unit: number,
  ): { cols: number; rows: number; perPage: number; pages: number };
  fitName(
    name: string,
    width: number,
    height: number,
  ): { lines: string[]; size: number };
  toSay(
    slots: Partial<Slot>[],
    seen: Record<string, boolean>,
    now: number,
  ): Partial<Slot>[];
  readEvents(text: string, from: number): { events: unknown[]; at: number };
  bell(): ArrayBuffer;
  sounds(screen: unknown): boolean;
}

const context = createContext({});
runInContext(source, context);
const rules = (context as { TvLite: Rules }).TvLite;

describe('la cartelera liviana en navegadores viejos (SPEC-51)', () => {
  it('es ES5: un televisor viejo no entiende nada más nuevo', () => {
    const languageOptions = { ecmaVersion: 5, sourceType: 'script' } as const;
    expect(new Linter().verify(source, { languageOptions })).toEqual([]);
    expect(
      new Linter().verify('var a = () => 1;', { languageOptions }),
    ).toHaveLength(1);
  });

  it('no usa lo que esos navegadores no traen', () => {
    const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(code).not.toMatch(
      /\bfetch\(|\bPromise\b|Object\.assign|\bIntl\b|\.includes\(|\.padStart|\.closest\(|\.append\(|\.remove\(\)|\bnew (Map|Set|URL|EventSource)\b|\.normalize\(/,
    );
    expect(read('app.css')).not.toMatch(
      /display:\s*(grid|flex)|var\(--|\bgap:|clamp\(|inset:|aspect-ratio|\bmin\(|\bmax\(/,
    );
  });

  it('todo lo pide a su propio dominio', () => {
    // El nombre del formato SVG no es una dirección que se pida.
    const page = source.replace("'http://www.w3.org/2000/svg'", '');
    expect(page + read('index.html') + read('app.css')).not.toMatch(
      /(src|href)="https?:|url\(["']?https?:|'https?:\/\//,
    );
  });
});

describe('lo que muestra', () => {
  it('la franja dice el servicio y el número, el nombre en pantalla o Admisiones', () => {
    const base = { serviceName: 'Consulta externa', officeNumber: 1 };
    expect(rules.placeOf({ ...base, place: 'CONS 01- CONSULTA EXTERNA' })).toBe(
      'CONSULTA EXTERNA 1',
    );
    expect(rules.placeOf({ ...base, place: 'CONS 01 PEDIATRÍA' })).toBe(
      'CONSULTA EXTERNA PEDIATRIA 1',
    );
    expect(
      rules.placeOf({ ...base, officeNumber: null, place: 'Rayos X 2' }),
    ).toBe('Rayos X 2');
    expect(
      rules.placeOf({
        roomId: 'r',
        serviceName: 'Admisiones',
        place: 'Ventanilla 1',
        officeNumber: null,
      }),
    ).toBe('Admisiones');
  });

  it('SPEC-54: el dibujo que manda la foto; sin él o con otro, ninguno', () => {
    expect(rules.iconOf({ icon: 'tooth' })).toMatch(/^M168,24/);
    expect(rules.iconOf({ icon: 'stethoscope' })).toMatch(/^M240,160/);
    for (const icon of [null, undefined, 'otro', 'toString'])
      expect(rules.iconOf({ icon })).toBe('');
  });

  it('debajo del nombre, las columnas activas; el documento, solo 4 dígitos', () => {
    expect(
      rules.detailOf(
        {
          serviceName: 'Odontología',
          professionalName: ' ANA ',
          documentLast4: '1234',
          calledAt: '2026-12-23T18:05:00Z',
        },
        [
          { field: 'patient' },
          { field: 'office' },
          { field: 'professional' },
          { field: 'document' },
          { field: 'calledAt' },
          { field: 'program' },
        ],
        -300,
      ),
    ).toBe('ANA · •••1234 · 1:05 p. m.');
  });

  it('la hora es la del negocio, sin mirar la zona del televisor', () => {
    const at = Date.parse('2026-12-23T05:26:00Z');
    expect(rules.clock(at, -300)).toBe('12:26 a. m.');
    expect(rules.clock(at, 330)).toBe('10:56 a. m.');
  });

  it('solo los llamados, y el consultorio 2 antes que el 10', () => {
    const slot = (place: string, ticketId: string | null): Slot => ({
      ticketId,
      place,
      seat: place,
      serviceName: '',
      officeNumber: null,
    });
    const shown = rules.called([
      slot('Consultorio 10', 'a'),
      slot('Consultorio 3', null),
      slot('Consultorio 2', 'b'),
    ]);
    expect(Array.from(shown, (s) => s.place)).toEqual([
      'Consultorio 2',
      'Consultorio 10',
    ]);
  });

  describe('siempre del 1 en adelante (SPEC-51, v2)', () => {
    const slot = (
      serviceName: string,
      officeNumber: number | null,
      place = `Consultorio ${officeNumber}`,
      roomId?: string,
    ): Slot => ({
      ticketId: place,
      place,
      seat: place,
      serviceName,
      officeNumber,
      roomId,
    });
    const order = (slots: Slot[]) =>
      Array.from(rules.called(slots), (s) => s.place.replace(/^\D+ /, ''));
    const room = [
      slot('Odontología', 10),
      slot('Odontología', 5),
      slot('Consulta externa', 1),
      slot('Consulta externa', 3),
      slot('Consulta externa', 2),
      slot('Consulta externa', 9),
    ];

    it('por el número de la puerta, sea del servicio que sea; el 4 entra en su sitio', () => {
      expect(order(room)).toEqual(['1', '2', '3', '5', '9', '10']);
      expect(order([...room, slot('Pediatría', 4)])).toEqual([
        '1',
        '2',
        '3',
        '4',
        '5',
        '9',
        '10',
      ]);
    });

    it('«Consultorio 4B» es el 4; sin número y ventanillas, al final', () => {
      const shown = rules.called([
        slot('Admisiones', null, 'Ventanilla 1', 'sala'),
        slot('Imágenes', null, 'Rayos X 2'),
        slot('Consulta externa', null, 'Consultorio 4B'),
        ...room,
      ]);
      expect(Array.from(shown, (s) => s.place)).toEqual([
        'Consultorio 1',
        'Consultorio 2',
        'Consultorio 3',
        'Consultorio 4B',
        'Consultorio 5',
        'Consultorio 9',
        'Consultorio 10',
        'Rayos X 2',
        'Ventanilla 1',
      ]);
    });
  });

  it('hasta 5 en una columna y desde 6 en dos; con 1, 2 o 3 la tarjeta mide lo mismo', () => {
    const shape = (count: number) => {
      const { cols, rows } = rules.plan(count, 1268, 860, 10.8);
      return [cols, rows];
    };
    expect([1, 2, 3, 5, 6, 7, 10].map(shape)).toEqual([
      [1, 3],
      [1, 3],
      [1, 3],
      [1, 5],
      [2, 3],
      [2, 4],
      [2, 5],
    ]);
  });

  it('un nombre largo va en dos renglones y uno corto no se parte', () => {
    const long = rules.fitName('MARÍA CAMILA RODRÍGUEZ HERNÁNDEZ', 557, 118);
    expect(Array.from(long.lines)).toEqual([
      'MARÍA CAMILA',
      'RODRÍGUEZ HERNÁNDEZ',
    ]);
    // En un renglón quedaba en 24 px.
    expect(long.size).toBeGreaterThan(40);
    const short = rules.fitName('ANA PÉREZ', 557, 118);
    expect(Array.from(short.lines)).toEqual(['ANA PÉREZ']);
    expect(Array.from(rules.fitName('MONTES', 100, 118).lines)).toEqual([
      'MONTES',
    ]);
  });

  it.each([1, 5, 6, 12, 16, 40])('con %i turnos caben todos', (count) => {
    for (const [width, height] of [
      [1200, 860],
      [600, 860],
      [1900, 400],
      [320, 200],
    ]) {
      const plan = rules.plan(count, width, height, 10.8);
      expect(plan.pages * plan.perPage).toBeGreaterThanOrEqual(count);
      expect(plan.rows).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('lo que dice', () => {
  const now = Date.parse('2026-12-23T15:00:30Z');
  const call = (voiceId: string, calledAt: string) => ({ voiceId, calledAt });

  it('cada llamado una vez, del más viejo al más nuevo; repetir vuelve a sonar', () => {
    const seen: Record<string, boolean> = {};
    const photo = [
      call('b', '2026-12-23T15:00:28Z'),
      call('a', '2026-12-23T15:00:20Z'),
    ];
    const first = rules.toSay(photo, seen, now);
    expect(Array.from(first, (s) => s.voiceId)).toEqual(['a', 'b']);
    expect(rules.toSay(photo, seen, now)).toHaveLength(0);
    expect(
      rules.toSay([call('a2', '2026-12-23T15:00:29Z')], seen, now),
    ).toHaveLength(1);
  });

  it('los de hace rato no se dicen al abrir, y tampoco después', () => {
    const seen: Record<string, boolean> = {};
    const old = [call('viejo', '2026-12-23T14:58:00Z')];
    expect(rules.toSay(old, seen, now)).toHaveLength(0);
    expect(seen).toEqual({ viejo: true });
  });

  it('lee el canal por partes, con un mensaje cortado a la mitad', () => {
    const whole =
      'id: 1\nretry: 1000\ndata: {"type":"heartbeat"}\n\ndata: {"type":"board';
    const one = rules.readEvents(whole, 0);
    expect(JSON.stringify(one.events)).toBe('[{"type":"heartbeat"}]');
    const two = rules.readEvents(whole + '.changed"}\r\n\r\n', one.at);
    expect(JSON.stringify(two.events)).toBe('[{"type":"board.changed"}]');
    expect(
      rules.readEvents('data: roto\n\ndata: {"type":"x"}\n\n', 0).events,
    ).toHaveLength(1);
  });

  it('pide el OK solo donde algo va a sonar', () => {
    const screen = (queue: boolean, video: boolean, videoMuted?: boolean) => ({
      layout: { queue: { visible: queue }, video: { visible: video } },
      media: { videoMuted },
    });
    expect(rules.sounds(screen(true, true, true))).toBe(true);
    expect(rules.sounds(screen(false, true, false))).toBe(true);
    expect(rules.sounds(screen(false, true, true))).toBe(false);
    expect(rules.sounds(screen(false, true))).toBe(false);
    expect(rules.sounds(screen(false, false, false))).toBe(false);
  });

  it('la campana es un WAV de 16 bits', () => {
    const bytes = Buffer.from(rules.bell());
    expect(bytes.toString('latin1', 0, 4)).toBe('RIFF');
    expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  });
});
