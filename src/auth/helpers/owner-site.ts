import { EntityManager } from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import type { User } from '../entities/user.entity';
import { UserRole } from '../interfaces/user-role';

export const INACTIVE_SITE =
  'El servicio de tu institución no está activo. Comunícate con Turnetix.';

/** Si la cuenta es la del dueño de una institución (SPEC-56). */
export const isOwner = (
  user: Pick<User, 'role' | 'organizationId'>,
): user is typeof user & { organizationId: string } =>
  user.role === UserRole.ADMIN && !!user.organizationId;

/**
 * La sede `businessId`, solo si es de la institución de ese dueño. Es la única
 * puerta entre sedes: quien no sea dueño, o pida una ajena, recibe null.
 */
export async function siteOfOwner(
  manager: EntityManager,
  user: Pick<User, 'role' | 'organizationId'>,
  businessId: string | null,
): Promise<Business | null> {
  if (!businessId || !isOwner(user)) return null;
  return manager.findOneBy(Business, {
    id: businessId,
    organizationId: user.organizationId,
  });
}

/** La primera sede encendida: por si la del dueño está apagada al entrar. */
export async function anyActiveSiteOfOwner(
  manager: EntityManager,
  user: Pick<User, 'role' | 'organizationId'>,
): Promise<Business | null> {
  if (!isOwner(user)) return null;
  return manager.findOne(Business, {
    where: { organizationId: user.organizationId, isActive: true },
    order: { createdAt: 'ASC' },
  });
}
