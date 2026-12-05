import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { META_ROLES } from '../decorators/role-protected.decorator';
import { META_SECTION } from '../decorators/require-section.decorator';
import { User } from '../entities/user.entity';
import { canAccessSection } from '../interfaces/sections';
import { UserRole } from '../interfaces/user-role';

@Injectable()
export class UserRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // Método primero, luego la clase: @Auth puede ir en cualquiera de los dos.
    const targets = [context.getHandler(), context.getClass()];
    const validRoles = this.reflector.getAllAndOverride<UserRole[] | undefined>(
      META_ROLES,
      targets,
    );
    const sections = this.reflector.getAllAndOverride<string[] | undefined>(
      META_SECTION,
      targets,
    );

    const req = context.switchToHttp().getRequest<Request>();
    const user = req.user as User | undefined;
    if (!user) throw new BadRequestException('Usuario no encontrado.');

    if (
      validRoles &&
      validRoles.length > 0 &&
      !validRoles.includes(user.role)
    ) {
      throw new ForbiddenException('No tienes permiso para esta acción.');
    }

    if (
      sections &&
      sections.length > 0 &&
      !sections.some((key) => canAccessSection(user.role, user.sections, key))
    ) {
      throw new ForbiddenException('No tienes acceso a esta sección.');
    }

    return true;
  }
}
