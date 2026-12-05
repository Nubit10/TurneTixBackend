import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth } from '@nestjs/swagger';
import { UserRoleGuard } from '../guards/user-role.guard';

export const META_SECTION = 'sections';

/**
 * Exige token válido y acceso a ALGUNA de las secciones (o llaves de acción)
 * indicadas. Equivale a `requireSeccion(...)` del monolito. El SUPER_ADMIN no
 * tiene secciones.
 */
export function RequireSection(...keys: string[]) {
  return applyDecorators(
    SetMetadata(META_SECTION, keys),
    UseGuards(AuthGuard(), UserRoleGuard),
    ApiBearerAuth(),
  );
}
