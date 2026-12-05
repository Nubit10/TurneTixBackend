import { ForbiddenException } from '@nestjs/common';
import { SecurityEventSignature } from '../../security/interfaces/security-events';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

/** Los datos de dominio son de un negocio: el super admin (sin negocio) no entra. */
export function requireBusiness(user: AuthenticatedUser): string {
  if (!user.businessId)
    throw new ForbiddenException('Esta acción es de un negocio.');
  return user.businessId;
}

/** Quién hizo la acción, desde dónde y en qué negocio (registro de eventos). */
export function signatureOf(
  user: AuthenticatedUser,
  ip: string | null,
): SecurityEventSignature {
  return {
    businessId: user.businessId,
    userId: user.id,
    userName: user.fullName,
    ip,
  };
}
