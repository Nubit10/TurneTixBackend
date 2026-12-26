import { type EntityManager, In } from 'typeorm';
import { ScreenRoom } from '../entities/screen-room.entity';

/**
 * Los televisores que muestran alguna de esas salas de espera (SPEC-62): a
 * los que hay que avisar cuando cambia lo que hay en ellas.
 */
export async function screensShowing(
  m: EntityManager,
  roomIds: readonly (string | null)[],
): Promise<string[]> {
  const ids = roomIds.filter((id) => id !== null);
  if (ids.length === 0) return [];
  const rows = await m.find(ScreenRoom, { where: { roomId: In(ids) } });
  return [...new Set(rows.map((r) => r.screenId))];
}
