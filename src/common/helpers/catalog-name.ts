import { normalizedName } from './normalized-name';

/**
 * Nombres de los catálogos del médico (programas y especialidades, SPEC-05).
 * Portado de `lib/catalogo-del-medico/reglas.ts` del monolito.
 */

/** Cómo se guarda el nombre: sin espacios de sobra ("  Ruta   materna " → "Ruta materna"). */
export const sanitizeName = (name: string): string =>
  name.trim().replace(/\s+/g, ' ');

/**
 * Con qué se compara un nombre: saneado y sin mayúsculas. Es lo que guarda la
 * columna `nameKey`, con índice único en la base.
 */
export const catalogNameKey = (name: string): string =>
  normalizedName(sanitizeName(name));

/** Por nombre, en español ("Ácido" junto a "A"). */
export function sortByName<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** Para `@Transform` en los DTO: sanea el nombre antes de validarlo. */
export const sanitizeNameTransform = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? sanitizeName(value) : value;

/**
 * Los que CUENTAN para un médico: activos y de su servicio actual. Si le
 * cambian el servicio, los viejos quedan guardados pero no se muestran.
 */
export function currentFor<T extends { isActive: boolean; serviceId: string }>(
  serviceIdOfProfessional: string,
  items: T[],
): T[] {
  return items.filter(
    (item) => item.isActive && item.serviceId === serviceIdOfProfessional,
  );
}

/** Qué filas sobran y cuáles faltan: las que se quedan no se reescriben (conservan su fecha). */
export function assignmentDiff(
  current: string[],
  next: string[],
): { remove: string[]; add: string[] } {
  return {
    remove: current.filter((id) => !next.includes(id)),
    add: next.filter((id) => !current.includes(id)),
  };
}
