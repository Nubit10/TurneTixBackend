import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { bearerOf } from '../../doctor-access/guards/doctor-session.guard';
import { ScreenSession, ScreensService } from '../screens.service';

export type RequestWithScreen = Request & { screen?: ScreenSession };

/** El token `Bearer` del televisor (SPEC-20, D1). No acepta otros tokens. */
@Injectable()
export class ScreenSessionGuard implements CanActivate {
  constructor(private readonly screens: ScreensService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithScreen>();
    request.screen = await this.screens.validate(bearerOf(request));
    return true;
  }
}
