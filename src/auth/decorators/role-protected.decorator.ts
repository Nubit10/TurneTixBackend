import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../interfaces/user-role';

export const META_ROLES = 'roles';

export const RoleProtected = (...roles: UserRole[]) =>
  SetMetadata(META_ROLES, roles);
