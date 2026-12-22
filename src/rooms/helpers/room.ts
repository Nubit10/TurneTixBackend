/** Las salas (SPEC-30). Puro. */
import { sanitizeName } from '../../screen-filter/helpers/coverage';

export const MAX_ROOMS = 100;
export const FLOOR_MAX = 40;

export const repeatedRoomName = (name: string) =>
  `Ya existe una sala llamada "${sanitizeName(name)}".`;

/** Si `wanted` son exactamente los `ids`, cada uno una vez (reglas 4 y 11). */
export function sameMembers(
  wanted: readonly string[],
  ids: readonly string[],
): boolean {
  const set = new Set(wanted);
  return (
    set.size === wanted.length &&
    wanted.length === ids.length &&
    ids.every((id) => set.has(id))
  );
}
