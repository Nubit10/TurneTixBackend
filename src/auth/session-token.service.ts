import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { User } from './entities/user.entity';
import { SESSION_MAX_MS, parseDurationMs } from './helpers/session-duration';
import { JwtPayload } from './interfaces/jwt-payload.interface';

export interface IssuedToken {
  token: string;
  /** Vencimiento del token, en ms. */
  expiresAt: number;
}

/**
 * Emite los tokens de sesión. Una renovación conserva la sesión (`sid`) y su
 * inicio (`sst`): el token nunca vive más allá de 12 h desde el login.
 */
@Injectable()
export class SessionTokenService {
  private readonly tokenTtlMs: number;

  constructor(
    private readonly jwtService: JwtService,
    configService: ConfigService,
  ) {
    this.tokenTtlMs = parseDurationMs(
      configService.get<string>('JWT_EXPIRES_IN'),
      2 * 60 * 60 * 1000,
    );
  }

  /** Token de una sesión nueva (login). */
  startSession(user: User): IssuedToken {
    return this.issue(user, randomUUID(), Date.now());
  }

  /** Token renovado de una sesión que ya existe. */
  renew(user: User, sessionId: string, sessionStartedAt: number): IssuedToken {
    return this.issue(user, sessionId, sessionStartedAt);
  }

  sessionEndsAt(sessionStartedAt: number): Date {
    return new Date(sessionStartedAt + SESSION_MAX_MS);
  }

  private issue(user: User, sid: string, sst: number): IssuedToken {
    const now = Date.now();
    const expiresAt = Math.min(now + this.tokenTtlMs, sst + SESSION_MAX_MS);
    const payload: JwtPayload = {
      id: user.id,
      businessId: user.businessId,
      role: user.role,
      cv: user.credentialsVersion,
      sid,
      sst,
    };
    const token = this.jwtService.sign(payload, {
      expiresIn: Math.max(1, Math.floor((expiresAt - now) / 1000)),
    });
    return { token, expiresAt };
  }
}
