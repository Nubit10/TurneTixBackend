/**
 * LAS COLUMNAS DE LA CARTELERA, LAS ABREVIATURAS Y EL FONDO (SPEC-19;
 * monolito: `columnas-cartelera.ts`, `fondo-pantalla.ts`). Puro.
 *
 * Lo que no se muestra NO VIAJA: el nombre y el documento del paciente solo
 * salen si una columna activa los pide (ver `patientDataFor`).
 */

export const BOARD_FIELDS = [
  'patient',
  'document',
  'service',
  'office',
  'professional',
  'calledAt',
  'program',
  'specialty',
] as const;
export type BoardField = (typeof BOARD_FIELDS)[number];

/** Lo que puede mostrar la columna Servicio además del servicio. */
export const SERVICE_SHOWS = [
  'program',
  'specialty',
  'programOrSpecialty',
] as const;
export type ServiceShow = (typeof SERVICE_SHOWS)[number];
export const OFFICE_SHOWS = ['service', ...SERVICE_SHOWS] as const;
export type OfficeShow = (typeof OFFICE_SHOWS)[number];

export interface BoardColumn {
  field: BoardField;
  title: string;
  active: boolean;
  /** Solo `office`: el icono del servicio junto al N.º. */
  serviceIcon?: boolean;
  /** Solo `service`. */
  show?: ServiceShow;
  /** Solo `service`: por consultorio. */
  showByOffice?: Record<string, OfficeShow>;
}

export interface FieldInfo {
  field: BoardField;
  title: string;
  description: string;
  /** Saca a la sala un dato personal del paciente: Ajustes lo avisa. */
  personal: boolean;
}

export const FIELDS: Record<BoardField, FieldInfo> = {
  patient: {
    field: 'patient',
    title: 'Paciente',
    description: 'Nombre completo del paciente, tal como está en su cita.',
    personal: true,
  },
  document: {
    field: 'document',
    title: 'Documento',
    description:
      'Últimos 4 dígitos del documento del paciente (nunca el documento completo).',
    personal: true,
  },
  service: {
    field: 'service',
    title: 'Servicio',
    description:
      'Servicio del consultorio, con su abreviatura si tiene una (o el programa o la especialidad del médico, si se elige).',
    personal: false,
  },
  office: {
    field: 'office',
    title: 'N.º',
    description: 'Número del consultorio donde se atiende el turno.',
    personal: false,
  },
  professional: {
    field: 'professional',
    title: 'Médico',
    description: 'Nombre del profesional que llamó al paciente.',
    personal: false,
  },
  calledAt: {
    field: 'calledAt',
    title: 'Hora',
    description: 'Hora del último llamado.',
    personal: false,
  },
  program: {
    field: 'program',
    title: 'Programa',
    description:
      'Programa del médico (PYM, Crónicos...) si tiene uno solo; con varios o ninguno queda en blanco.',
    personal: false,
  },
  specialty: {
    field: 'specialty',
    title: 'Especialidad',
    description:
      'Especialidad del médico si tiene una sola; con varias o ninguna queda en blanco.',
    personal: false,
  },
};

export const MAX_ACTIVE_COLUMNS = 5;
export const MAX_TITLE = 24;
export const MAX_OFFICE_EXCEPTIONS = 60;
export const MAX_ABBREVIATIONS = 80;
export const MAX_ABBREVIATION = 16;
export const MAX_BACKGROUND = 500;

export const INITIAL_COLUMNS: readonly BoardColumn[] = [
  { field: 'patient', title: FIELDS.patient.title, active: true },
  { field: 'service', title: FIELDS.service.title, active: true },
  { field: 'office', title: FIELDS.office.title, active: true },
];

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

/** Por qué no se pueden guardar, o null. `offices`: ids del negocio. */
export function columnsProblem(
  columns: readonly BoardColumn[],
  offices: ReadonlySet<string>,
): string | null {
  const seen = new Set<string>();
  for (const c of columns) {
    const name = FIELDS[c.field].title;
    if (seen.has(c.field)) return `La columna "${name}" está repetida.`;
    seen.add(c.field);
    const title = c.title.trim();
    if (!title) return `Ponle un título a la columna de ${name.toLowerCase()}.`;
    if (title.length > MAX_TITLE)
      return `El título "${title}" es demasiado largo (máximo ${MAX_TITLE} letras).`;
    if (c.serviceIcon !== undefined && c.field !== 'office')
      return 'El icono del servicio solo va en la columna del consultorio.';
    if ((c.show || c.showByOffice) && c.field !== 'service')
      return 'Qué muestra el servicio solo se elige en la columna del servicio.';
    const exceptions = Object.keys(c.showByOffice ?? {});
    if (exceptions.length > MAX_OFFICE_EXCEPTIONS)
      return `Como mucho ${MAX_OFFICE_EXCEPTIONS} consultorios con su propia elección.`;
    if (exceptions.some((id) => !offices.has(id)))
      return 'Uno de los consultorios elegidos no existe. Recarga la página.';
  }
  if (columns.filter((c) => c.active).length > MAX_ACTIVE_COLUMNS)
    return `Como mucho ${MAX_ACTIVE_COLUMNS} columnas activas: con más, no se leen desde el fondo de la sala.`;
  if (!columns.some((c) => c.active))
    return 'Deja al menos una columna activa.';
  return null;
}

/**
 * SPEC-42: quien mostraba el código del turno pasa a mostrar el nombre. Quita
 * `code` y enciende `patient`, salvo que ya haya cinco columnas activas (el
 * televisor recibe el nombre igual).
 */
function withoutCode(value: readonly unknown[]): readonly unknown[] {
  const isField = (field: string) => (c: unknown) =>
    (c as { field?: unknown } | null)?.field === field;
  if (!value.some(isField('code'))) return value;
  const rest = value.filter((c) => !isField('code')(c)) as BoardColumn[];
  const active = rest.filter((c) => c?.active === true);
  if (active.some(isField('patient')) || active.length >= MAX_ACTIVE_COLUMNS)
    return rest;
  return rest.some(isField('patient'))
    ? rest.map((c) => (isField('patient')(c) ? { ...c, active: true } : c))
    : [
        { field: 'patient', title: FIELDS.patient.title, active: true },
        ...rest,
      ];
}

/** Lo guardado, validado al LEERLO: lo que no sirve se descarta. */
export function storedColumns(value: unknown): BoardColumn[] {
  if (!Array.isArray(value)) return [...INITIAL_COLUMNS];
  const seen = new Set<string>();
  const columns: BoardColumn[] = [];
  for (const raw of withoutCode(value) as Array<Record<string, unknown>>) {
    if (!raw || !isOneOf(BOARD_FIELDS, raw.field) || seen.has(raw.field))
      continue;
    seen.add(raw.field);
    const title =
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim().slice(0, MAX_TITLE)
        : FIELDS[raw.field].title;
    const column: BoardColumn = {
      field: raw.field,
      title,
      active: raw.active === true,
    };
    if (raw.field === 'office' && typeof raw.serviceIcon === 'boolean')
      column.serviceIcon = raw.serviceIcon;
    if (raw.field === 'service') {
      if (isOneOf(SERVICE_SHOWS, raw.show)) column.show = raw.show;
      const byOffice = officeExceptions(raw.showByOffice);
      if (byOffice) column.showByOffice = byOffice;
    }
    columns.push(column);
  }
  return columns.some((c) => c.active) ? columns : [...INITIAL_COLUMNS];
}

function officeExceptions(value: unknown): Record<string, OfficeShow> | null {
  if (!value || typeof value !== 'object') return null;
  const valid = Object.entries(value as Record<string, unknown>)
    .filter((e): e is [string, OfficeShow] => isOneOf(OFFICE_SHOWS, e[1]))
    .slice(0, MAX_OFFICE_EXCEPTIONS);
  return valid.length ? Object.fromEntries(valid) : null;
}

export const activeColumns = (columns: readonly BoardColumn[]) =>
  columns.filter((c) => c.active);

export const shows = (columns: readonly BoardColumn[], field: BoardField) =>
  columns.some((c) => c.active && c.field === field);

/** Qué muestra la columna Servicio en ese consultorio; null = el servicio. */
export function serviceShowIn(
  columns: readonly BoardColumn[],
  officeId: string,
): ServiceShow | null {
  const service = columns.find((c) => c.active && c.field === 'service');
  if (!service) return null;
  const exception = service.showByOffice?.[officeId];
  if (exception) return exception === 'service' ? null : exception;
  return service.show ?? null;
}

/** Si hay que buscar el programa o la especialidad de los médicos. */
export function needs(
  columns: readonly BoardColumn[],
  what: 'program' | 'specialty',
): boolean {
  if (shows(columns, what)) return true;
  const service = columns.find((c) => c.active && c.field === 'service');
  if (!service) return false;
  const all = [
    service.show,
    ...Object.values(service.showByOffice ?? {}),
  ].filter(Boolean);
  return all.some((s) => s === what || s === 'programOrSpecialty');
}

// --- Abreviaturas ---

export interface Abbreviation {
  name: string;
  short: string;
}

/** Para COMPARAR: sin tildes, en mayúsculas, sin espacios de más. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function abbreviationsProblem(
  list: readonly Abbreviation[],
): string | null {
  if (list.length > MAX_ABBREVIATIONS)
    return `Como mucho ${MAX_ABBREVIATIONS} abreviaturas.`;
  const seen = new Set<string>();
  for (const { name, short } of list) {
    const key = normalizeText(name);
    if (!key) return 'Escribe el nombre que se abrevia.';
    if (seen.has(key)) return `"${name.trim()}" tiene dos abreviaturas.`;
    seen.add(key);
    if (!short.trim()) return `Escribe la abreviatura de "${name.trim()}".`;
    if (short.trim().length > MAX_ABBREVIATION)
      return `La abreviatura de "${name.trim()}" es demasiado larga (máximo ${MAX_ABBREVIATION} letras).`;
  }
  return null;
}

export function storedAbbreviations(value: unknown): Abbreviation[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: Abbreviation[] = [];
  for (const raw of value as Array<Record<string, unknown>>) {
    if (typeof raw?.name !== 'string' || typeof raw.short !== 'string')
      continue;
    const key = normalizeText(raw.name);
    const short = raw.short.trim().slice(0, MAX_ABBREVIATION);
    if (!key || !short || seen.has(key)) continue;
    seen.add(key);
    result.push({ name: raw.name.trim(), short });
  }
  return result.slice(0, MAX_ABBREVIATIONS);
}

/** El nombre del servicio con su abreviatura, si tiene. */
export function abbreviate(
  name: string,
  list: readonly Abbreviation[],
): string {
  const key = normalizeText(name);
  return list.find((a) => normalizeText(a.name) === key)?.short ?? name;
}

// --- Fondo (D1) ---

export const BACKGROUND_NONE = 'none';

export function backgroundProblem(value: string): string | null {
  if (value === '' || value === BACKGROUND_NONE) return null;
  if (value.length > MAX_BACKGROUND)
    return 'La dirección de la imagen de fondo es demasiado larga.';
  try {
    if (new URL(value).protocol === 'https:') return null;
  } catch {
    // cae abajo
  }
  return 'El fondo tiene que ser la imagen de fábrica, liso o una dirección https de una imagen.';
}

// --- Lo del paciente que puede salir a la sala ---

/** Solo lo que una columna activa pide; lo demás ni aparece como clave. */
export function patientDataFor(
  columns: readonly BoardColumn[],
  patient: { document?: string | null },
): { documentLast4?: string } {
  const digits = (patient.document ?? '').replace(/\D/g, '');
  return {
    ...(shows(columns, 'document') && digits.length >= 4
      ? { documentLast4: digits.slice(-4) }
      : {}),
  };
}
