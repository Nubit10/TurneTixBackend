/** Las salas de espera (SPEC-30 y 62). Puro. */
import { sanitizeName } from '../../screen-filter/helpers/coverage';
import { floorName } from './floor';

export const MAX_ROOMS = 100;

export const repeatedRoomName = (name: string, floor: number) =>
  `Ya hay una sala llamada "${sanitizeName(name)}" en el ${floorName(floor)}.`;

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
