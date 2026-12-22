import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { RevokedSession } from '../entities/revoked-session.entity';
import { User } from '../entities/user.entity';
import { SESSION_MAX_MS } from '../helpers/session-duration';
import { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { UserRole } from '../interfaces/user-role';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(RevokedSession)
    private readonly revokedRepository: Repository<RevokedSession>,
    configService: ConfigService,
  ) {
    super({
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    const invalid = () =>
      new UnauthorizedException(
        'La sesión no es válida. Vuelve a iniciar sesión.',
      );

    if (!payload?.id || !payload.sid || typeof payload.sst !== 'number')
      throw invalid();
    if (Date.now() > payload.sst + SESSION_MAX_MS) throw invalid();

    const user = await this.userRepository.findOne({
      where: { id: payload.id },
      relations: { business: true, room: true },
    });
    if (!user) throw invalid();

    if (!user.isActive)
      throw new UnauthorizedException(
        'El usuario está inactivo, habla con un administrador.',
      );

    if (user.role !== UserRole.SUPER_ADMIN && !user.business?.isActive)
      throw new UnauthorizedException('El negocio está inactivo.');

    if (user.credentialsVersion !== payload.cv) throw invalid();

    const revoked = await this.revokedRepository.existsBy({
      sessionId: payload.sid,
    });
    if (revoked) throw invalid();

    return Object.assign(user, {
      sessionId: payload.sid,
      sessionStartedAt: payload.sst,
    });
  }
}
