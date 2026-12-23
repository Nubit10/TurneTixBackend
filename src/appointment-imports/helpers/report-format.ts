/**
 * DE QUIÉN ES EL ARCHIVO (SPEC-49). Los títulos se comparan por su nombre, no
 * por su posición. Orden: el formato guardado del negocio, los conocidos y, si
 * ninguno casa, se pregunta: nunca se adivina y se carga. Puro.
 */
import {
  DateOrder,
  FormatField,
  FormatRules,
  NameOrder,
  ReportFormat,
} from '../interfaces/import-format';
import { plainText, UnknownFormat } from './report-row';

export const SALUD_PLUS = 'Salud Plus';
export const KUBAPP = 'Kubapp';

/** Los que trae el sistema: un formato guardado no puede llamarse igual. */
export const BUILTIN_NAMES = [SALUD_PLUS, KUBAPP] as const;

const NEEDED: readonly FormatField[] = [
  'date',
  'time',
  'professional',
  'patientName',
  'patientFirstName',
  'patientLastName',
];

/** Un título sin tildes, mayúsculas, signos ni espacios de más. */
export function headerName(value: unknown): string {
  return plainText(value)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export type Positions = Partial<Record<FormatField, number>>;

/** Dónde está cada columna del formato en esa fila; null si falta alguna de las que hacen falta. */
export function positionsOf(
  format: ReportFormat,
  row: readonly unknown[],
): Positions | null {
  const names = Array.from(row, headerName);
  const positions: Positions = {};
  for (const [field, title] of Object.entries(format.columns) as Array<
    [FormatField, string | undefined]
  >) {
    if (!title) continue;
    const at = names.indexOf(headerName(title));
    if (at >= 0) positions[field] = at;
    // El documento y lo demás pueden faltar un día; la fecha o el médico, no.
    else if (NEEDED.includes(field)) return null;
  }
  return positions;
}

const DOCUMENT_TITLES = [
  'documento',
  'numero documento',
  'numero de documento',
  'no documento',
  'nro documento',
  'num documento',
  'identificacion',
  'numero identificacion',
  'numero de identificacion',
  'no identificacion',
  'nro identificacion',
  'cedula',
];

/**
 * Kubapp (regla 3): apellidos primero, y el documento solo si algún día lo
 * trae. Su especialidad y su consultorio no se miran.
 */
export function kubappFor(row: readonly unknown[]): ReportFormat {
  const document = Array.from(row, headerName).find((name) =>
    DOCUMENT_TITLES.includes(name),
  );
  return {
    name: KUBAPP,
    columns: {
      date: 'Fecha Cita',
      time: 'Hora',
      professional: 'Profesional',
      patientName: 'Nombre Beneficiario',
      ...(document ? { document } : {}),
    },
    dateOrder: DateOrder.DMY,
    nameOrder: NameOrder.LAST_NAME_FIRST,
  };
}

/** El guardado que mejor casa con esa fila: el de más columnas; empate, el primero. */
export function savedFor(
  saved: readonly ReportFormat[],
  row: readonly unknown[],
): { format: ReportFormat; positions: Positions } | null {
  let best: { format: ReportFormat; positions: Positions } | null = null;
  for (const format of saved) {
    const positions = positionsOf(format, row);
    if (!positions) continue;
    if (
      !best ||
      Object.keys(positions).length > Object.keys(best.positions).length
    )
      best = { format, positions };
  }
  return best;
}

// --- La propuesta para un archivo desconocido ---

/** Ni "Fecha de nacimiento" es la de la cita, ni "Nombre EPS" el paciente. */
const NOT_THE_APPOINTMENT =
  /\b(nacimiento|creacion|registro|asignacion|solicitud|impresion|eps|entidad|acudiente|usuario que|telefono|correo)\b/;

/** En orden: el primer título que casa se queda con el dato. */
const LOOKS_LIKE: ReadonlyArray<[FormatField, RegExp]> = [
  ['documentType', /^(tipo|tipo (de )?(doc\w*|identificacion|id))$/],
  [
    'document',
    /\b(documento|identificacion|cedula)\b|^(doc|id paciente|no id)$/,
  ],
  ['date', /^(fecha|dia)\b|\bfecha\b/],
  ['time', /^hora\b/],
  ['cups', /\b(cups|cusp)\b/],
  ['procedure', /\b(procedimiento|proc)\b/],
  [
    'professional',
    /\b(profesional|medic[oa]|doctor|doctora|especialista|prestador|prof)\b/,
  ],
  ['patientLastName', /^apellidos?\b/],
  ['patientFirstName', /^(nombres|primer nombre)\b/],
  [
    'patientName',
    /\b(paciente|beneficiario|afiliado|usuario|nombre completo)\b|^nombre$/,
  ],
];

function suggestColumns(headers: readonly string[]) {
  const columns: Partial<Record<FormatField, string>> = {};
  const free = headers.filter((h) => !NOT_THE_APPOINTMENT.test(headerName(h)));
  const taken = new Set<string>();
  for (const [field, looks] of LOOKS_LIKE) {
    const found = free.find((h) => !taken.has(h) && looks.test(headerName(h)));
    if (!found) continue;
    columns[field] = found;
    taken.add(found);
  }
  // El nombre va en una columna o en dos, no de las dos formas.
  if (columns.patientFirstName && columns.patientLastName)
    delete columns.patientName;
  else {
    columns.patientName ??= columns.patientFirstName;
    if (!columns.patientName) delete columns.patientName;
    delete columns.patientFirstName;
    delete columns.patientLastName;
  }
  return columns;
}

/** Con las fechas del archivo: "13/01" solo puede ser día/mes; "01/13", mes/día. */
function suggestDateOrder(samples: readonly unknown[]): DateOrder {
  for (const value of samples) {
    const parts = /^(\d{1,4})[/.-](\d{1,2})/.exec(plainText(value).trim());
    if (!parts) continue;
    if (parts[1].length === 4) return DateOrder.YMD;
    if (Number(parts[2]) > 12) return DateOrder.MDY;
    if (Number(parts[1]) > 12) return DateOrder.DMY;
  }
  return DateOrder.DMY;
}

const SAMPLES = 3;
/** El encabezado de un archivo desconocido se busca solo arriba. */
const HEADER_WITHIN = 30;
/** Menos títulos que estos no son una tabla de citas (fecha, médico y paciente). */
const MIN_HEADERS = 3;

/** Los títulos de esa fila (texto, sin repetir) y su posición. */
function titlesOf(row: readonly unknown[]) {
  const seen = new Set<string>();
  const titles: { header: string; index: number }[] = [];
  Array.from(row).forEach((cell, index) => {
    const header = typeof cell === 'string' ? cell.trim() : '';
    const name = headerName(header);
    if (!name || !/\p{L}/u.test(name) || seen.has(name)) return;
    seen.add(name);
    titles.push({ header, index });
  });
  return titles;
}

/**
 * Las columnas de un archivo que nadie conoce, con ejemplos y una propuesta
 * que solo sirve para llenar la pantalla. Null si no parece una tabla.
 */
export function describeUnknown(
  matrix: readonly (readonly unknown[])[],
): UnknownFormat | null {
  let best: { at: number; titles: ReturnType<typeof titlesOf> } | null = null;
  let bestScore = -1;
  matrix.slice(0, HEADER_WITHIN).forEach((row, at) => {
    const titles = titlesOf(row ?? []);
    if (titles.length < MIN_HEADERS) return;
    // La fila que más se parece a un encabezado; empate, la primera.
    const score = Object.keys(
      suggestColumns(titles.map((t) => t.header)),
    ).length;
    if (score > bestScore) {
      best = { at, titles };
      bestScore = score;
    }
  });
  if (!best) return null;
  const { at, titles } = best as {
    at: number;
    titles: ReturnType<typeof titlesOf>;
  };
  const below = matrix.slice(at + 1);
  const valuesAt = (index: number) =>
    below.map((row) => row?.[index]).filter((v) => sampleText(v) !== '');
  const columns = suggestColumns(titles.map((t) => t.header));
  const dateAt = titles.find((t) => t.header === columns.date)?.index;
  const rules: FormatRules = {
    dateOrder: suggestDateOrder(dateAt === undefined ? [] : valuesAt(dateAt)),
    nameOrder: NameOrder.FIRST_NAME_FIRST,
  };
  return {
    columns: titles.map(({ header, index }) => ({
      header,
      samples: [...new Set(valuesAt(index).map(sampleText))].slice(0, SAMPLES),
    })),
    suggested: { columns, ...rules },
  };
}

/** Una celda como se lee en pantalla. */
function sampleText(value: unknown): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    const iso = value.toISOString();
    if (iso.startsWith('1899-12-')) return iso.slice(11, 16);
    const time = iso.slice(11, 16);
    return time === '00:00' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${time}`;
  }
  return plainText(value).replace(/\s+/g, ' ').trim().slice(0, 80);
}

// --- Guardar un formato ---

/** Qué le falta o le sobra a un formato configurado; null si sirve. */
export function formatProblem(format: ReportFormat): string | null {
  const { columns, name } = format;
  if (!headerName(name)) return 'Ponle un nombre al formato.';
  if (BUILTIN_NAMES.some((n) => headerName(n) === headerName(name)))
    return `"${name}" ya es un formato del sistema. Usa otro nombre.`;
  if (!columns.date) return 'Indica qué columna es la fecha de la cita.';
  if (!columns.professional) return 'Indica qué columna es el profesional.';
  const apart = Boolean(columns.patientFirstName && columns.patientLastName);
  const halves = Boolean(columns.patientFirstName ?? columns.patientLastName);
  if (columns.patientName ? halves : !apart)
    return 'Indica el nombre del paciente: una columna con el nombre completo, o una de nombres y otra de apellidos.';
  const used = Object.values(columns).filter(Boolean).map(headerName);
  if (used.some((title) => !title))
    return 'Una de las columnas elegidas no tiene título.';
  if (new Set(used).size !== used.length)
    return 'La misma columna está elegida para dos datos distintos.';
  return null;
}
