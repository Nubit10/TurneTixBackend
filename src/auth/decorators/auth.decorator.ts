import { applyDecorators, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth } from '@nestjs/swagger';
import { UserRoleGuard } from '../guards/user-role.guard';
import { UserRole } from '../interfaces/user-role';
import { RoleProtected } from './role-protected.decorator';

/** Exige token válido y, si se pasan roles, al menos uno de ellos. */
export function Auth(...roles: UserRole[]) {
  return applyDecorators(
    RoleProtected(...roles),
    UseGuards(AuthGuard(), UserRoleGuard),
    ApiBearerAuth(),
  );
}
