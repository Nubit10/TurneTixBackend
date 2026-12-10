import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type { RequestWithScreen } from '../guards/screen-session.guard';

/** El televisor de la sesión (requiere `ScreenSessionGuard`). */
export const GetScreen = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const { screen } = context.switchToHttp().getRequest<RequestWithScreen>();
    if (!screen)
      throw new InternalServerErrorException(
        'La ruta del televisor no tiene ScreenSessionGuard.',
      );
    return screen;
  },
);
