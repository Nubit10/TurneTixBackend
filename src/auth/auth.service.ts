import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { RateLimiter } from '../security/helpers/rate-limiter';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { ownPasswordNote } from '../users/helpers/account-audit';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import { RevokedSession } from './entities/revoked-session.entity';
import { User } from './entities/user.entity';
import { LoginLimiter } from './helpers/login-limiter';
import { OwnPasswordBrake } from './helpers/own-password-brake';
import { comparePassword, DUMMY_HASH, hashPassword } from './helpers/passwords';
import { toPublicUser } from './helpers/public-user';
import {
  anyActiveSite,
  INACTIVE_SITE,
  managesSeveral,
  siteInReach,
} from './helpers/site-reach';
import { AuthenticatedUser } from './interfaces/authenticated-user.interface';
import { SECTIONS } from './interfaces/sections';
import { UserRole } from './interfaces/user-role';
import { SessionTokenService } from './session-token.service';

const INVALID_CREDENTIALS = 'Usuario o contraseña incorrectos.';
/** La contraseña es la suya, pero su sede está apagada o suspendida. */
export const BUSINESS_INACTIVE = 'business_inactive';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly limiter: LoginLimiter;
  private readonly ownPassword: OwnPasswordBrake;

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
    rateLimiter: RateLimiter,
  ) {
    this.limiter = new LoginLimiter(rateLimiter);
    this.ownPassword = new OwnPasswordBrake(rateLimiter);
  }

  async login(dto: LoginDto, ip: string | null) {
    const username = dto.username.trim().toLowerCase();
    const accountKey = username;
    // Lo que se anota del usuario, acotado: es texto de quien hace la petición.
    const noted = username.slice(0, 80);
    const reject = (reason: string, businessId: string | null = null) =>
      this.securityEvents.record({
        businessId,
        type: EVENTS.INICIO_SESION,
        success: false,
        identifier: noted,
        ip,
        detail: { motivo: reason },
      });

    const brake = this.limiter.check(accountKey, ip);
    if (brake !== 'allowed') {
      await reject(
        brake === 'account_on_hold'
          ? 'demasiados_intentos_usuario'
          : 'demasiados_intentos_ip',
      );
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: brake,
          message:
            brake === 'account_on_hold'
              ? 'Por seguridad, esta cuenta quedó en espera tras varios intentos fallidos. Espera unos minutos (como máximo 15) y vuelve a intentarlo.'
              : 'Hay demasiados intentos de entrada desde esta red. Espera unos minutos y vuelve a intentarlo.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const { user, passwordOk } = await this.limiter.verify(
      accountKey,
      async () => {
        const account = await this.findAccount(username);
        const ok = await comparePassword(
          dto.password,
          account?.password ?? DUMMY_HASH,
        );
        // Antes de soltar el turno: así el siguiente ya ve este fallo.
        if (!account || !account.isActive || !ok)
          this.limiter.recordFailure(accountKey, ip);
        return { user: account, passwordOk: ok };
      },
    );

    if (!user || !user.isActive || !passwordOk) {
      await reject('credenciales_invalidas', user?.businessId ?? null);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    this.limiter.recordSuccess(accountKey, ip);
    if (user.role !== UserRole.SUPER_ADMIN && !user.business?.isActive) {
      const site = await anyActiveSite(this.userRepository.manager, user.id);
      if (!site) {
        await reject('sede_inactiva', user.businessId);
        // Ya demostró que la cuenta es suya: se le dice la verdad.
        throw new ForbiddenException({
          statusCode: HttpStatus.FORBIDDEN,
          code: BUSINESS_INACTIVE,
          message: INACTIVE_SITE,
        });
      }
      user.businessId = site.id;
      user.business = site;
    }
    this.deviceTracker.trustIp(user.businessId, ip);
    await this.securityEvents.record({
      businessId: user.businessId,
      type: EVENTS.INICIO_SESION,
      success: true,
      userId: user.id,
      userName: user.fullName,
      identifier: user.username,
      ip,
    });
    await this.userRepository.update(user.id, { lastLoginAt: new Date() });
    return this.sessionResponse(user, this.sessionTokens.startSession(user));
  }

  checkAuthStatus(user: AuthenticatedUser) {
    return this.sessionResponse(
      user,
      this.sessionTokens.renew(user, user.sessionId, user.sessionStartedAt),
    );
  }

  /** SPEC-65: quien lleva varias sedes pasa a otra sin volver a entrar. */
  async enterSite(
    user: AuthenticatedUser,
    businessId: string,
    ip: string | null,
  ) {
    const site = await siteInReach(
      this.userRepository.manager,
      user.id,
      businessId,
    );
    if (!site) throw new NotFoundException('La sede indicada no existe.');
    if (!site.isActive)
      throw new BadRequestException(
        `${site.name} no está activa. Comunícate con Turnetix.`,
      );
    user.businessId = site.id;
    user.business = site;
    await this.securityEvents.record({
      businessId: site.id,
      type: EVENTS.SEDE_ABIERTA,
      success: true,
      userId: user.id,
      userName: user.fullName,
      identifier: site.name,
      ip,
    });
    return this.checkAuthStatus(user);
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

    this.ownPassword.check(user.id);
    const account = await this.userRepository.findOne({
      where: { id: user.id },
      select: { id: true, password: true, credentialsVersion: true },
    });
    if (
      !account?.password ||
      !(await comparePassword(dto.currentPassword, account.password))
    ) {
      this.ownPassword.failed(user.id);
      throw await fail(
        'contrasena_actual_incorrecta',
        'La contraseña actual no es correcta.',
      );
    }
    this.ownPassword.succeeded(user.id);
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
      organizationId: true,
      fullName: true,
      username: true,
      password: true,
      role: true,
      area: true,
      isActive: true,
      sections: true,
      roomId: true,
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

  private async sessionResponse(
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
    /** Con más de una sede entra a «Tus sedes» y no directo a la suya (SPEC-65). */
    const managesSites =
      user.role === UserRole.ADMIN &&
      (await managesSeveral(this.userRepository.manager, user.id));
    return { ...toPublicUser(user), managesSites, business, ...issued };
  }
}
