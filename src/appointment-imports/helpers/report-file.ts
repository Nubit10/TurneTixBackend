/**
 * Leer el archivo del reporte: XML (`<Detalles …/>` con todo en atributos) o
 * XLSX (la misma tabla con títulos encima). Se decide por el CONTENIDO, no por
 * la extensión: el servidor de informes exporta un `.xls` que por dentro es XML.
 * Un XLSX puede ser de otro sistema: `report-format.ts` dice de cuál (SPEC-49).
 *
 * El XML se lee con expresiones regulares: lo genera siempre el mismo informe,
 * es plano y sin anidar. Si cambia de forma, lo que falla es encontrar filas, y
 * eso se avisa; no se lee mal un dato en silencio.
 */
import { FormatSource, ReportFormat } from '../interfaces/import-format';
import {
  describeUnknown,
  headerName,
  kubappFor,
  Positions,
  positionsOf,
  SALUD_PLUS,
  savedFor,
} from './report-format';
import {
  parseFormatRow,
  RawFields,
  ReportRead,
  ReportRow,
  RowError,
  gather,
  parseRow,
} from './report-row';

/**
 * ExcelJS abre el libro entero en memoria y en el hilo principal: un Excel de
 * 9 MB bloqueaba el servidor segundos. 2 MB alcanza de sobra para un día.
 */
export const MAX_XLSX_BYTES = 2 * 1024 * 1024;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function unescapeXml(value: string): string {
  return value.replace(/&(#\d+|#x[0-9a-fA-F]+|\w+);/g, (all, name: string) => {
    if (name.startsWith('#x'))
      return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#'))
      return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name] ?? all;
  });
}

function attributesOf(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const [, name, value] of tag.matchAll(/([\w.:]+)\s*=\s*"([^"]*)"/g))
    attributes[name] = unescapeXml(value);
  return attributes;
}

const onlyError = (reason: string): ReportRead => ({
  rows: [],
  errors: [{ row: 0, reason }],
  dates: [],
});

export function readXml(content: string, timeZone: string): ReportRead {
  const tags = [...content.matchAll(/<Detalles\b([^>]*?)\/?>/g)].map(
    (m) => m[1],
  );
  if (tags.length === 0)
    return onlyError(
      'El archivo XML no contiene citas (no se encontró ninguna etiqueta <Detalles>). Verifica que sea el Reporte de citas asignadas y no otro informe.',
    );
  return gather(
    tags.map((tag, index) => {
      const a = attributesOf(tag);
      return parseRow(
        index + 1,
        {
          date: a.fecha_inicio,
          time: a.hora_inicio,
          documentType: a.tipo_documento,
          document: a.numero_documento1,
          patientName: a.nombre_paciente,
          cups: a.cusp ?? a.cups,
          procedure: a.NombreProcedimiento,
          office: a.descripcion_consultorio,
          professional: a.nombre_profesional,
        },
        timeZone,
      );
    }),
  );
}

type SaludPlusField = Exclude<
  keyof RawFields,
  'patientFirstName' | 'patientLastName'
>;

/** Cómo se llama cada columna de Salud Plus, sin tildes, mayúsculas ni puntos. */
const COLUMNS: Record<SaludPlusField, string[]> = {
  date: ['fecha'],
  time: ['hora'],
  documentType: ['tipo', 'tipo doc', 'tipo documento'],
  document: ['documento', 'numero documento', 'no documento'],
  patientName: ['nombre paciente', 'paciente'],
  cups: ['cups', 'cusp'],
  procedure: ['nombre proc', 'procedimiento', 'nombre procedimiento'],
  office: ['consultorio', 'descripcion consultorio'],
  professional: ['nombre prof', 'profesional', 'nombre profesional'],
};

const REQUIRED: Array<[SaludPlusField, string]> = [
  ['date', 'Fecha'],
  ['time', 'Hora'],
  ['document', 'Documento'],
  ['patientName', 'Nombre Paciente'],
  ['professional', 'Nombre prof.'],
];

/** Por NOMBRE, no por posición: el informe se exporta con las columnas marcadas. */
function mapColumns(
  header: unknown[],
): Partial<Record<SaludPlusField, number>> {
  const positions: Partial<Record<SaludPlusField, number>> = {};
  header.forEach((cell, index) => {
    const name = headerName(cell);
    if (!name) return;
    for (const [field, aliases] of Object.entries(COLUMNS) as Array<
      [SaludPlusField, string[]]
    >) {
      if (positions[field] === undefined && aliases.includes(name))
        positions[field] = index;
    }
  });
  return positions;
}

/** Títulos que solo escribe Salud Plus. */
const SALUD_PLUS_MARKS = ['nombre prof', 'nombre proc'];

/**
 * El encabezado de Salud Plus: con todo lo obligatorio, o con un título que
 * solo usa él (y entonces `readMatrix` dice qué columnas le faltan).
 */
const isSaludPlus = (row: unknown[]) => {
  const positions = mapColumns(row);
  if (REQUIRED.every(([field]) => positions[field] !== undefined)) return true;
  return (
    positions.document !== undefined &&
    positions.patientName !== undefined &&
    Array.from(row, headerName).some((name) => SALUD_PLUS_MARKS.includes(name))
  );
};

export interface FormatChoice {
  /** Los guardados del negocio, del más reciente al más viejo. */
  saved?: readonly ReportFormat[];
  /** El que acaba de configurar el administrador: se usa ese y ningún otro. */
  chosen?: ReportFormat;
}

export const NEW_FORMAT =
  'Este archivo tiene un formato nuevo. Indica qué es cada columna.';
const NO_TABLE =
  'No se encontró la tabla de citas en el archivo. La primera hoja debe traer una fila con los títulos de las columnas y, debajo, una cita por fila.';
const CHOSEN_NOT_HERE =
  'El archivo no trae las columnas elegidas para ese formato. Revisa que sea el archivo correcto.';

/** La hoja con el formato que le toca (SPEC-49, regla 2). */
export function readSheet(
  matrix: unknown[][],
  timeZone: string,
  { saved = [], chosen }: FormatChoice = {},
): ReportRead {
  const candidates = chosen ? [chosen] : saved;
  for (const [at, row] of matrix.entries()) {
    const found = savedFor(candidates, row);
    if (found)
      return readWithFormat(matrix, at, found.format, found.positions, {
        timeZone,
        source: 'saved',
      });
  }
  if (chosen) return onlyError(CHOSEN_NOT_HERE);
  for (const [at, row] of matrix.entries()) {
    if (isSaludPlus(row))
      return {
        ...readMatrix(matrix, timeZone),
        format: { name: SALUD_PLUS, source: 'builtin' },
      };
    const kubapp = kubappFor(row);
    const positions = positionsOf(kubapp, row);
    if (positions)
      return readWithFormat(matrix, at, kubapp, positions, {
        timeZone,
        source: 'builtin',
      });
  }
  const unknown = describeUnknown(matrix);
  return unknown ? { ...onlyError(NEW_FORMAT), unknown } : onlyError(NO_TABLE);
}

function readWithFormat(
  matrix: unknown[][],
  headerAt: number,
  format: ReportFormat,
  positions: Positions,
  { timeZone, source }: { timeZone: string; source: FormatSource },
): ReportRead {
  const cell = (row: unknown[], field: keyof Positions) => {
    const index = positions[field];
    return index === undefined ? '' : row[index];
  };
  const parsed: Array<ReportRow | RowError> = [];
  for (let i = headerAt + 1; i < matrix.length; i += 1) {
    const row = matrix[i];
    if (row.every((value) => cellText(value) === '')) continue;
    parsed.push(
      parseFormatRow(
        i + 1,
        {
          date: cell(row, 'date'),
          time: cell(row, 'time'),
          documentType: cell(row, 'documentType'),
          document: cell(row, 'document'),
          patientName: cell(row, 'patientName'),
          patientFirstName: cell(row, 'patientFirstName'),
          patientLastName: cell(row, 'patientLastName'),
          cups: cell(row, 'cups'),
          procedure: cell(row, 'procedure'),
          office: '',
          professional: cell(row, 'professional'),
        },
        timeZone,
        {
          dateOrder: format.dateOrder,
          nameOrder: format.nameOrder,
          withTime: positions.time !== undefined,
        },
      ),
    );
  }
  return { ...gather(parsed), format: { name: format.name, source } };
}

/** La hoja como matriz de celdas: el encabezado se BUSCA. */
export function readMatrix(matrix: unknown[][], timeZone: string): ReportRead {
  const headerIndex = matrix.findIndex((row) => {
    const positions = mapColumns(row ?? []);
    return (
      positions.document !== undefined && positions.patientName !== undefined
    );
  });
  if (headerIndex < 0)
    return onlyError(
      'No se encontró el encabezado del reporte. Debe traer al menos las columnas Documento y Nombre Paciente.',
    );
  const positions = mapColumns(matrix[headerIndex]);
  const missing = REQUIRED.filter(([f]) => positions[f] === undefined).map(
    ([, label]) => label,
  );
  if (missing.length > 0)
    return {
      rows: [],
      errors: [
        {
          row: headerIndex + 1,
          reason: `Al reporte le faltan columnas: ${missing.join(', ')}.`,
        },
      ],
      dates: [],
    };
  const cell = (row: unknown[], field: SaludPlusField) => {
    const index = positions[field];
    return index === undefined ? '' : row[index];
  };
  const parsed: Array<ReportRow | RowError> = [];
  for (let i = headerIndex + 1; i < matrix.length; i += 1) {
    const row = matrix[i] ?? [];
    if (row.every((value) => cellText(value) === '')) continue;
    parsed.push(
      parseRow(
        i + 1,
        {
          date: cell(row, 'date'),
          time: cell(row, 'time'),
          documentType: cell(row, 'documentType'),
          document: cell(row, 'document'),
          patientName: cell(row, 'patientName'),
          cups: cell(row, 'cups'),
          procedure: cell(row, 'procedure'),
          office: cell(row, 'office'),
          professional: cell(row, 'professional'),
        },
        timeZone,
      ),
    );
  }
  return gather(parsed);
}

function cellText(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return '';
}

const isZip = (data: Uint8Array) => data[0] === 0x50 && data[1] === 0x4b;

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const isLegacyExcel = (data: Uint8Array) =>
  OLE.every((byte, i) => data[i] === byte);

export const XLSX_TOO_BIG = `El Excel pesa más de ${MAX_XLSX_BYTES / 1024 / 1024} MB. Súbelo por días, o exporta el reporte como XML.`;
const LEGACY_EXCEL =
  'El archivo es un Excel antiguo (.xls binario), que este sistema no lee. Vuelve a exportar el Reporte de citas asignadas como XML, o ábrelo en Excel y guárdalo como .xlsx.';
const XLSX_DAMAGED =
  'El archivo de Excel está dañado o no se puede abrir. Vuelve a exportar el Reporte de citas asignadas e inténtalo de nuevo.';
const XML_DAMAGED =
  'El archivo XML está dañado (trae caracteres que no se pueden leer). Vuelve a exportar el Reporte de citas asignadas e inténtalo de nuevo.';

/** Un archivo malformado es un error del archivo (400), no del sistema. */
async function withReason(
  read: () => Promise<ReportRead>,
  reason: string,
): Promise<ReportRead> {
  try {
    return await read();
  } catch {
    return onlyError(reason);
  }
}

export async function readReportFile(
  data: Uint8Array,
  timeZone: string,
  choice: FormatChoice = {},
): Promise<ReportRead> {
  if (isZip(data) && data.length > MAX_XLSX_BYTES)
    return onlyError(XLSX_TOO_BIG);
  if (isZip(data))
    return withReason(() => readXlsx(data, timeZone, choice), XLSX_DAMAGED);
  if (isLegacyExcel(data)) return onlyError(LEGACY_EXCEL);
  return withReason(() => {
    // Como el monolito: sin `fatal`. `TextDecoder` ya quita el BOM inicial.
    const content = new TextDecoder('utf-8').decode(data);
    return Promise.resolve({
      ...readXml(content, timeZone),
      format: { name: SALUD_PLUS, source: 'builtin' as const },
    });
  }, XML_DAMAGED);
}

async function readXlsx(
  data: Uint8Array,
  timeZone: string,
  choice: FormatChoice,
): Promise<ReportRead> {
  // Solo aquí: la mayoría de las cargas son XML y no la necesitan.
  const { Workbook } = await import('exceljs');
  const book = new Workbook();
  await book.xlsx.load(Buffer.from(data) as unknown as ArrayBuffer);
  const sheet = book.worksheets[0];
  if (!sheet) return onlyError('El archivo de Excel no tiene ninguna hoja.');
  const matrix: unknown[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    matrix[row.number - 1] = values.map(cellValue);
  });
  for (let i = 0; i < matrix.length; i += 1) matrix[i] ??= [];
  return readSheet(matrix, timeZone, choice);
}

/** Fórmulas, hipervínculos y texto enriquecido llegan como objetos. */
function cellValue(value: unknown): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    const object = value as {
      result?: unknown;
      text?: unknown;
      richText?: Array<{ text: string }>;
    };
    if (Array.isArray(object.richText))
      return object.richText.map((part) => part.text).join('');
    if (object.text !== undefined) return object.text;
    if (object.result !== undefined) return object.result;
    return '';
  }
  return value;
}
