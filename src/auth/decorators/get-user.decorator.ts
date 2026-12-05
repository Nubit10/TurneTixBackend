import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import { Request } from 'express';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

type UserField = Exclude<keyof AuthenticatedUser, 'normalizeFields'>;

/** Usuario autenticado (o uno de sus campos, p. ej. 'businessId'). Requiere @Auth(). */
export const GetUser = createParamDecorator(
  (field: UserField | undefined, ctx: ExecutionContext) => {
    const req = ctx.switchToHttp().getRequest<Request>();
    const user = req.user as AuthenticatedUser | undefined;

    if (!user) {
      throw new InternalServerErrorException(
        'Usuario no encontrado en la petición (¿falta @Auth()?).',
      );
    }

    return field ? user[field] : user;
  },
);
