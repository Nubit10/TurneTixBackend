import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { DoctorSession, DoctorSessionService } from '../doctor-session.service';

export type RequestWithDoctor = Request & { doctor?: DoctorSession };

/** El token `Bearer` de la sesión del médico (SPEC-14). No acepta el JWT del personal. */
export function bearerOf(request: Request): string | null {
  const header = request.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

@Injectable()
export class DoctorSessionGuard implements CanActivate {
  constructor(private readonly sessions: DoctorSessionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithDoctor>();
    request.doctor = await this.sessions.validate(bearerOf(request));
    return true;
  }
}
