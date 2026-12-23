/** El orden de la fecha escrita en el archivo. */
export enum DateOrder {
  DMY = 'DMY',
  MDY = 'MDY',
  YMD = 'YMD',
}

/** Cómo escribe el archivo los nombres de pacientes y médicos. */
export enum NameOrder {
  FIRST_NAME_FIRST = 'FIRST_NAME_FIRST',
  LAST_NAME_FIRST = 'LAST_NAME_FIRST',
}

/** Los datos que se pueden tomar de un archivo (SPEC-49). */
export const FORMAT_FIELDS = [
  'date',
  'time',
  'professional',
  'patientName',
  'patientFirstName',
  'patientLastName',
  'document',
  'documentType',
  'procedure',
  'cups',
] as const;

export type FormatField = (typeof FORMAT_FIELDS)[number];

/**
 * Dato → título de su columna. La especialidad y el consultorio del archivo no
 * se piden: se configuran en el sistema (decisión del dueño, 2026-12-22).
 */
export type FormatColumns = Partial<Record<FormatField, string>>;

export interface FormatRules {
  dateOrder: DateOrder;
  nameOrder: NameOrder;
}

export interface ReportFormat extends FormatRules {
  name: string;
  columns: FormatColumns;
}

export type FormatSource = 'builtin' | 'saved';

/** Con qué se leyó un archivo. */
export interface FormatUsed {
  name: string;
  source: FormatSource;
}
