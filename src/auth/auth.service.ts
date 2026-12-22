import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { RateLimiter } from '../security/helpers/rate-limiter';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { IdentityVerifierService } from '../identity-providers/identity-verifier.service';
import { ownPasswordNote } from '../users/helpers/account-audit';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RevokedSession } from './entities/revoked-session.entity';
import { User } from './entities/user.entity';
import { LoginLimiter } from './helpers/login-limiter';
import { comparePassword, DUMMY_HASH, hashPassword } from './helpers/passwords';
import { toPublicUser } from './helpers/public-user';
import { AuthSource } from './interfaces/auth-source';
import { AuthenticatedUser } from './interfaces/authenticated-user.interface';
import { SECTIONS } from './interfaces/sections';
import { UserRole } from './interfaces/user-role';
import { SessionTokenService } from './session-token.service';

const INVALID_CREDENTIALS = 'Usuario o contraseña incorrectos.';
const SOMEONE_ELSES_SYSTEM = 'el sistema del negocio';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly limiter: LoginLimiter;

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    @InjectRepository(RevokedSession)
    private readonly revokedRepository: Repository<RevokedSession>,
    private readonly sessionTokens: SessionTokenService,
    private readonly securityEvents: SecurityEventsService,
    private readonly deviceTracker: DeviceTrackerService,
    private readonly identityVerifier: IdentityVerifierService,
    rateLimiter: RateLimiter,
  ) {
    this.limiter = new LoginLimiter(rateLimiter);
  }

  async login(dto: LoginDto, ip: string | null) {
    const username = dto.username.trim().toLowerCase();
    const accountKey = username;
    // Lo que se anota del usuario, acotado: es texto de quien hace la petición.
    const noted = username.slice(0, 80);
    const reject = (
      reason: string,
      businessId: string | null = null,
      extra: Record<string, unknown> = {},
    ) =>
      this.securityEvents.record({
        businessId,
        type: EVENTS.INICIO_SESION,
        success: false,
        identifier: noted,
        ip,
        detail: { motivo: reason, ...extra },
      });

    const brake = this.limiter.check(accountKey, ip);
    if (brake !== 'allowed') {
      await reject(
        brake === 'account_on_hold'
          ? 'demasiados_intentos_usuario'
          : 'demasiados_intentos_ip',
      );
      throw new HttpException(
        brake === 'account_on_hold'
          ? 'Por seguridad, esta cuenta quedó en espera tras varios intentos fallidos. Espera unos minutos (como máximo 15) y vuelve a intentarlo.'
          : 'Hay demasiados intentos de entrada desde esta red. Espera unos minutos y vuelve a intentarlo.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.findAccount(username);
    // SPEC-33: el super admin siempre valida aquí (regla 1).
    const external =
      user?.authSource === AuthSource.EXTERNAL &&
      user.role !== UserRole.SUPER_ADMIN &&
      !!user.businessId;
    const passwordOk = external
      ? false
      : await comparePassword(dto.password, user?.password ?? DUMMY_HASH);

    const businessOk =
      user?.role === UserRole.SUPER_ADMIN || user?.business?.isActive === true;
    if (!user || !user.isActive || !businessOk || (!external && !passwordOk)) {
      this.limiter.recordFailure(accountKey, ip);
      await reject(
        'credenciales_invalidas',
        user?.businessId ?? null,
        external ? { via: 'externo' } : {},
      );
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (external) {
      const verification = await this.identityVerifier.verify(
        user.businessId!,
        user.externalUsername ?? user.username,
        dto.password,
      );
      if (verification.kind !== 'checked') {
        await reject(
          verification.kind === 'missing'
            ? 'proveedor_no_configurado'
            : 'proveedor_apagado',
          user.businessId,
          { via: 'externo' },
        );
        throw new ServiceUnavailableException(
          verification.kind === 'missing'
            ? 'Tu cuenta entra con el usuario del sistema del negocio, pero ese inicio de sesión no está configurado. Pide ayuda a un administrador.'
            : `El inicio de sesión con ${verification.displayName} está apagado. Pide ayuda a un administrador.`,
        );
      }
      const { outcome, displayName } = verification;
      if (outcome.result === 'unavailable') {
        // No es un intento fallido: no se sabe si la contraseña era buena.
        await reject('sistema_externo_no_responde', user.businessId, {
          via: 'externo',
          sistema: displayName,
          codigo: outcome.statusCode,
          razon: outcome.reason,
          ms: outcome.ms,
        });
        throw new ServiceUnavailableException(
          `No pudimos validar tu usuario con ${displayName}. Intenta de nuevo.`,
        );
      }
      if (outcome.result === 'rejected') {
        // Regla 2: un "no" del sistema externo cuenta como intento fallido.
        this.limiter.recordFailure(accountKey, ip);
        await reject(
          outcome.active === false
            ? 'cuenta_inactiva_externa'
            : 'credenciales_invalidas',
          user.businessId,
          { via: 'externo', sistema: displayName, codigo: outcome.statusCode },
        );
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }
      // El nombre del otro sistema manda (si lo da).
      if (outcome.name && outcome.name !== user.fullName) {
        await this.userRepository.update(user.id, { fullName: outcome.name });
        user.fullName = outcome.name;
      }
    }

    this.limiter.recordSuccess(accountKey, ip);
    this.deviceTracker.trustIp(user.businessId, ip);
    await this.securityEvents.record({
      businessId: user.businessId,
      type: EVENTS.INICIO_SESION,
      success: true,
      userId: user.id,
      userName: user.fullName,
      identifier: user.username,
      ip,
      ...(external ? { detail: { via: 'externo' } } : {}),
    });
    return this.sessionResponse(user, this.sessionTokens.startSession(user));
  }

  checkAuthStatus(user: AuthenticatedUser) {
    return this.sessionResponse(
      user,
      this.sessionTokens.renew(user, user.sessionId, user.sessionStartedAt),
    );
  }

  async logout(user: AuthenticatedUser) {
    await this.revokedRepository.delete({ expiresAt: LessThan(new Date()) });
    await this.revokedRepository.upsert(
      {
        sessionId: user.sessionId,
        userId: user.id,
        expiresAt: this.sessionTokens.sessionEndsAt(user.sessionStartedAt),
      },
      ['sessionId'],
    );
  }

  async changePassword(
    user: AuthenticatedUser,
    dto: ChangePasswordDto,
    ip: string | null,
  ) {
    const signature = {
      businessId: user.businessId,
      userId: user.id,
      userName: user.fullName,
      ip,
    };
    const fail = async (reason: string, message: string) => {
      await this.securityEvents.recordMany(
        [ownPasswordNote(user, false, reason)],
        signature,
      );
      return new BadRequestException(message);
    };

    // Regla 5: la contraseña de una cuenta EXTERNAL es la del otro sistema.
    if (user.authSource === AuthSource.EXTERNAL && user.businessId) {
      const provider = await this.identityVerifier.findOf(user.businessId);
      throw await fail(
        'cuenta_externa',
        `Tu contraseña se cambia en ${provider?.displayName ?? SOMEONE_ELSES_SYSTEM}.`,
      );
    }

    const account = await this.userRepository.findOne({
      where: { id: user.id },
      select: { id: true, password: true, credentialsVersion: true },
    });
    if (
      !account?.password ||
      !(await comparePassword(dto.currentPassword, account.password))
    ) {
      throw await fail(
        'contrasena_actual_incorrecta',
        'La contraseña actual no es correcta.',
      );
    }
    if (dto.currentPassword === dto.newPassword) {
      throw await fail(
        'contrasena_igual',
        'La contraseña nueva debe ser distinta de la actual.',
      );
    }

    try {
      await this.userRepository.update(user.id, {
        password: await hashPassword(dto.newPassword),
        credentialsVersion: account.credentialsVersion + 1,
      });
      await this.securityEvents.recordMany(
        [ownPasswordNote(user, true)],
        signature,
      );
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  getSections() {
    return SECTIONS;
  }

  /** El usuario es único en la plataforma: identifica la cuenta y su negocio. */
  private findAccount(username: string) {
    const select = {
      id: true,
      businessId: true,
      fullName: true,
      username: true,
      password: true,
      role: true,
      area: true,
      isActive: true,
      sections: true,
      roomId: true,
      authSource: true,
      externalUsername: true,
      credentialsVersion: true,
      createdAt: true,
      updatedAt: true,
    } as const;

    return this.userRepository.findOne({
      where: { username },
      relations: { business: true, room: true },
      select: {
        ...select,
        room: { id: true, name: true, floor: true },
        business: {
          id: true,
          name: true,
          code: true,
          timeZone: true,
          isActive: true,
        },
      },
    });
  }

  private sessionResponse(
    user: User,
    issued: { token: string; expiresAt: number },
  ) {
    const business = user.business
      ? {
          id: user.business.id,
          name: user.business.name,
          code: user.business.code,
          timeZone: user.business.timeZone,
        }
      : null;
    return { ...toPublicUser(user), business, ...issued };
  }
}
