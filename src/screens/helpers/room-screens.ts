import { type EntityManager, In } from 'typeorm';
import { Screen } from '../entities/screen.entity';
import { ScreenShow } from '../interfaces/screen-show';

/**
 * Los televisores que muestran "los consultorios de su sala" en esas salas
 * (SPEC-38, regla 6): a quienes avisar cuando un consultorio entra o sale.
 */
export async function screensOfRooms(
  m: EntityManager,
  businessId: string,
  roomIds: ReadonlyArray<string | null>,
): Promise<string[]> {
  const ids = [...new Set(roomIds.filter((r): r is string => !!r))];
  if (ids.length === 0) return [];
  const rows = await m.find(Screen, {
    where: { businessId, roomId: In(ids), show: ScreenShow.ROOM },
    select: { id: true },
  });
  return rows.map((s) => s.id);
}
