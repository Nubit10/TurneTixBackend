/**
 * Mapas en memoria con tope (SPEC-17, D1). Un `Map` recorre en orden de
 * inserción: borrar y volver a poner deja la clave como la más reciente, y el
 * tope descarta las que llevan más tiempo quietas.
 */
export function trimOldest<V>(map: Map<string, V>, max: number): void {
  for (const key of map.keys()) {
    if (map.size <= max) return;
    map.delete(key);
  }
}

/** Pone la clave como la más reciente y aplica el tope. */
export function putRecent<V>(
  map: Map<string, V>,
  key: string,
  value: V,
  max: number,
): void {
  map.delete(key);
  map.set(key, value);
  trimOldest(map, max);
}

/** Los últimos `max` de una lista. */
export const lastOf = <T>(list: T[], max: number): T[] =>
  list.length > max ? list.slice(list.length - max) : list;
