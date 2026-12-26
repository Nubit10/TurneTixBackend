import { EntityManager } from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import { User } from '../entities/user.entity';

export const INACTIVE_SITE =
  'El servicio de tu institución no está activo. Comunícate con Turnetix.';

/**
 * Hasta dónde llega una cuenta (SPEC-65), con `u` la cuenta y `b` la sede: la
 * suya siempre; un administrador, además, las asignadas o todas las de su
 * institución. Es la única regla: la usan la entrada, el token, «Tus sedes» y
 * los permisos entre cuentas. Sale de la base y no de `user.businessId`, que
 * dentro de la petición es la sede en la que está ahora.
 */
const REACHES = `(u."businessId" = b.id OR (u.role = 'ADMIN' AND (
  u."organizationId" = b."organizationId" OR EXISTS (
    SELECT 1 FROM user_sites us
     WHERE us."userId" = u.id AND us."businessId" = b.id))))`;

const sitesOf = (manager: EntityManager, userId: string) =>
  manager
    .createQueryBuilder(Business, 'b')
    .innerJoin(User, 'u', `u.id = :userId AND ${REACHES}`, { userId })
    .orderBy('b.createdAt', 'ASC')
    .addOrderBy('b.name', 'ASC');

/** La única puerta entre sedes: si no la lleva, null. */
export const siteInReach = async (
  manager: EntityManager,
  userId: string,
  businessId: string | null,
): Promise<Business | null> =>
  businessId
    ? sitesOf(manager, userId)
        .andWhere('b.id = :businessId', { businessId })
        .getOne()
    : null;

/** La primera encendida: por si la suya está apagada al entrar. */
export const anyActiveSite = (manager: EntityManager, userId: string) =>
  sitesOf(manager, userId).andWhere('b.isActive').getOne();

export const managesSeveral = async (manager: EntityManager, userId: string) =>
  (await sitesOf(manager, userId).getCount()) > 1;

/** Cuenta → las sedes a las que llega, de la más antigua a la más nueva. */
export async function sitesByUser(
  manager: EntityManager,
  userIds: string[],
): Promise<Map<string, { id: string; name: string }[]>> {
  const out = new Map<string, { id: string; name: string }[]>();
  if (!userIds.length) return out;
  const rows = await manager.query<
    { userId: string; id: string; name: string }[]
  >(
    `SELECT u.id AS "userId", b.id, b.name
       FROM users u JOIN businesses b ON ${REACHES}
      WHERE u.id = ANY($1::uuid[])
      ORDER BY b."createdAt", b.name`,
    [userIds],
  );
  for (const { userId, id, name } of rows)
    out.set(userId, [...(out.get(userId) ?? []), { id, name }]);
  return out;
}

/** Los administradores que llevan esa sede sin que sea la suya. */
export async function adminsFromElsewhere(
  manager: EntityManager,
  businessId: string,
): Promise<string[]> {
  const rows = await manager.query<{ id: string }[]>(
    `SELECT u.id FROM users u JOIN businesses b ON ${REACHES}
      WHERE b.id = $1 AND u."businessId" <> b.id`,
    [businessId],
  );
  return rows.map((r) => r.id);
}

/**
 * De esas sedes, las que quedan sin ningún administrador activo, sin contar a
 * `exceptUserId` (SPEC-65, regla 12).
 */
export function sitesWithoutAdmin(
  manager: EntityManager,
  siteIds: string[],
  exceptUserId: string | null = null,
): Promise<{ id: string; name: string }[]> {
  if (!siteIds.length) return Promise.resolve([]);
  return manager.query(
    `SELECT b.id, b.name FROM businesses b
      WHERE b.id = ANY($1::uuid[]) AND NOT EXISTS (
        SELECT 1 FROM users u
         WHERE u.role = 'ADMIN' AND u."isActive"
           AND ($2::uuid IS NULL OR u.id <> $2::uuid) AND ${REACHES})
      ORDER BY b."createdAt", b.name`,
    [siteIds, exceptUserId],
  );
}

export const SITE_WITHOUT_ADMIN = 'site_without_admin';

export const withoutAdminMessage = (names: string[]) =>
  names.length === 1
    ? `${names[0]} se quedaría sin administrador. Primero dale otro.`
    : `Estas sedes se quedarían sin administrador: ${names.join(', ')}. Primero dales otro.`;
