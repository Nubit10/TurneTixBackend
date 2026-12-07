import { STRICT_TIME } from '../../settings/helpers/shifts';
import { DATE_FORMAT } from '../helpers/local-time';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Motivo opcional: recortado y vacío = sin motivo. */
export const optionalReason = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export { DATE_FORMAT, STRICT_TIME };
export const DATE_MESSAGE =
  'Indica una fecha que exista, en formato AAAA-MM-DD.';
export const TIME_MESSAGE =
  'La hora debe tener el formato HH:MM, por ejemplo 07:00.';
export const REASON_MESSAGE =
  'El motivo puede tener como mucho 200 caracteres.';
