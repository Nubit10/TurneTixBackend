import { BadRequestException } from '@nestjs/common';
import { SECTIONS } from '../../auth/interfaces/sections';

/**
 * Nombres personalizados de las secciones del menú (monolito:
 * `lib/permissions/nombres-secciones.ts`). Solo cambia el texto mostrado: la
 * llave de permiso no se toca, así que renombrar no da ni quita acceso.
 * Se guardan SOLO los distintos del de fábrica; restaurar es quitar la llave.
 */
export type SectionNames = Record<string, string>;

export const MAX_SECTION_NAME = 40;

/** Solo las pantallas del catálogo: las llaves de acción no salen en el menú. */
export const SCREEN_SECTIONS = SECTIONS.filter((section) => !section.isAction);

/** Controles C0/C1 y los que invierten la dirección del texto. */
const FORBIDDEN =
  // eslint-disable-next-line no-control-regex -- buscarlos es justo la idea
  /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

export const SECTION_NAME_ERRORS = {
  unknown: 'Uno de los nombres es de una sección que no existe.',
  empty:
    'Cada nombre necesita al menos una letra. Para volver al de fábrica, usa "Restaurar".',
  tooLong: `Cada nombre puede tener como mucho ${MAX_SECTION_NAME} caracteres.`,
  forbidden: 'El nombre tiene caracteres que no se pueden mostrar.',
  notText: 'Cada nombre debe ser texto.',
} as const;

const factoryName = (key: string) =>
  SCREEN_SECTIONS.find((section) => section.key === key)?.label;

/** Valida el objeto entero y devuelve solo los cambiados (400 con el primer problema). */
export function validSectionNames(input: unknown): SectionNames {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new BadRequestException(SECTION_NAME_ERRORS.unknown);
  const changed: SectionNames = {};
  for (const [key, raw] of Object.entries(input)) {
    const factory = factoryName(key);
    if (factory === undefined)
      throw new BadRequestException(SECTION_NAME_ERRORS.unknown);
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== 'string')
      throw new BadRequestException(SECTION_NAME_ERRORS.notText);
    const name = raw.trim();
    if (!name) throw new BadRequestException(SECTION_NAME_ERRORS.empty);
    if (name.length > MAX_SECTION_NAME)
      throw new BadRequestException(SECTION_NAME_ERRORS.tooLong);
    if (FORBIDDEN.test(name))
      throw new BadRequestException(SECTION_NAME_ERRORS.forbidden);
    if (name !== factory) changed[key] = name;
  }
  return changed;
}

/**
 * Los guardados, leídos con tolerancia: una entrada que ya no sirve (sección
 * retirada, valor tocado a mano) se descarta y las demás siguen.
 */
export function storedSectionNames(value: unknown): SectionNames {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return {};
  const valid: SectionNames = {};
  for (const { key, label } of SCREEN_SECTIONS) {
    const name: unknown = Reflect.get(value, key);
    if (
      typeof name === 'string' &&
      name.trim() &&
      name.length <= MAX_SECTION_NAME &&
      !FORBIDDEN.test(name) &&
      name !== label
    )
      valid[key] = name;
  }
  return valid;
}
