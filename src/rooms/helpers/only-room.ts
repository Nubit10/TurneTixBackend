import type { EntityManager } from 'typeorm';
import { Room } from '../entities/room.entity';

/**
 * SPEC-62, regla 4: la agenda y las integraciones no dicen en qué sala esperan
 * los pacientes. Con una sola sala es esa; con varias o ninguna, null.
 */
export async function onlyRoomId(
  m: EntityManager,
  businessId: string,
): Promise<string | null> {
  const rooms = await m.find(Room, {
    where: { businessId },
    select: { id: true },
    take: 2,
  });
  return rooms.length === 1 ? rooms[0].id : null;
}
