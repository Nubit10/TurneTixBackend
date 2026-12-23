/**
 * NOMBRES Y APELLIDOS (SPEC-49, regla 7). Cada sistema los escribe en su
 * orden; aquí se guardan siempre nombres y después apellidos. Puro.
 */
import { NameOrder } from '../interfaces/import-format';

export interface PersonName {
  /** Nombres y apellidos, en ese orden. */
  full: string;
  /** Solo los nombres; null si no hay forma de saberlos. */
  first: string | null;
}

/**
 * Van con la palabra que sigue: "DE LA HOZ" y "SAN MARTIN" son un solo
 * apellido. "SANTA" no está: también es un apellido por sí sola.
 */
const PARTICLES = new Set([
  'de',
  'del',
  'la',
  'las',
  'los',
  'y',
  'da',
  'do',
  'dos',
  'san',
  'van',
  'von',
]);

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/** "DE LA HOZ PEREZ ANA" → ["DE LA HOZ", "PEREZ", "ANA"]. */
function unitsOf(text: string): string[] {
  const units: string[] = [];
  let pending: string[] = [];
  for (const word of clean(text).split(' ').filter(Boolean)) {
    pending.push(word);
    if (PARTICLES.has(word.toLocaleLowerCase('es'))) continue;
    units.push(pending.join(' '));
    pending = [];
  }
  // Una partícula suelta al final se queda con la última palabra.
  if (pending.length) units.push([units.pop(), ...pending].join(' ').trim());
  return units;
}

const joined = (first: string, last: string): PersonName => ({
  full: clean(`${first} ${last}`),
  first: first || null,
});

/** Nombres y apellidos en columnas separadas. */
export function nameFromParts(first: string, last: string): PersonName {
  return joined(clean(first), clean(last));
}

/**
 * El nombre completo de una sola celda. Una coma separa sin duda ("PEREZ
 * GOMEZ, ANA"). Sin ella, con los apellidos primero, los dos primeros son
 * apellidos; con dos palabras, uno y uno. Con los nombres primero se deja
 * como viene: no se sabe dónde empiezan los apellidos.
 */
export function orderedName(text: string, order: NameOrder): PersonName {
  const written = clean(text);
  if (order === NameOrder.FIRST_NAME_FIRST)
    return { full: written, first: null };
  const comma = written.indexOf(',');
  if (comma > 0)
    return joined(
      clean(written.slice(comma + 1)),
      clean(written.slice(0, comma)),
    );
  const units = unitsOf(written);
  if (units.length < 2) return { full: written, first: null };
  const surnames = units.length === 2 ? 1 : 2;
  return joined(
    units.slice(surnames).join(' '),
    units.slice(0, surnames).join(' '),
  );
}
