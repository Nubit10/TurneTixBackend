import { EntityManager, IsNull } from 'typeorm';
import { Office } from '../../offices/entities/office.entity';
import { Service } from '../../services/entities/service.entity';
import { Room } from '../entities/room.entity';

/**
 * LA SALA DE UN CONSULTORIO NUEVO (SPEC-57). Con una sola sala en el negocio
 * no hay nada que elegir: es esa. Sin esto, los consultorios que crea la carga
 * de la agenda quedaban sin sala y el televisor «Los de su sala» no mostraba
 * sus llamados. Con varias salas no se adivina: el panel avisa cuáles faltan.
 */
export async function onlyRoomOf(
  manager: EntityManager,
  businessId: string,
): Promise<string | null> {
  const rooms = await manager.find(Room, {
    where: { businessId },
    select: { id: true },
    take: 2,
  });
  return rooms.length === 1 ? rooms[0].id : null;
}

/** La sala para un consultorio de ese servicio; las ventanillas no la heredan. */
export async function roomForNewOffice(
  manager: EntityManager,
  businessId: string,
  serviceId: string | null,
): Promise<string | null> {
  const isDesk =
    !!serviceId &&
    (await manager.existsBy(Service, { id: serviceId, isAdmissions: true }));
  return isDesk ? null : onlyRoomOf(manager, businessId);
}

/** La primera sala del negocio recibe los consultorios que ya había sin sala. */
export async function fillFirstRoom(
  manager: EntityManager,
  businessId: string,
  roomId: string,
): Promise<void> {
  if ((await onlyRoomOf(manager, businessId)) !== roomId) return;
  const loose = await manager.find(Office, {
    where: { businessId, roomId: IsNull() },
    relations: { service: true },
  });
  const ids = loose.filter((o) => !o.service?.isAdmissions).map((o) => o.id);
  if (ids.length) await manager.update(Office, ids, { roomId });
}
