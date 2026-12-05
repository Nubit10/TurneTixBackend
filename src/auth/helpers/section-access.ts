import { ForbiddenException } from '@nestjs/common';
import { User } from '../entities/user.entity';
import { canAccessSection } from '../interfaces/sections';

/**
 * Para lo que la ruta deja ver a todos pero una OPCIÓN exige sección (p. ej.
 * `?all=true` para ver inactivos). Basta con tener una de las llaves.
 */
export function assertAnySection(
  user: Pick<User, 'role' | 'sections'>,
  ...keys: string[]
): void {
  if (keys.some((key) => canAccessSection(user.role, user.sections, key)))
    return;
  throw new ForbiddenException('No tienes acceso a esta sección.');
}
