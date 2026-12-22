import { RealtimeService } from '../realtime/realtime.service';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { todayIn } from '../appointments/helpers/local-time';
import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import { onlySimilarTo } from '../blocked-devices/helpers/similar-pin';
import { BusinessLogo } from '../brand/entities/business-logo.entity';
import { Business } from '../businesses/entities/business.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import { ProfessionalPin } from './entities/professional-pin.entity';
import { ProfessionalSession } from './entities/professional-session.entity';
import {
  isV2Pin,
  isValidPin,
  legacyAllowed,
  normalizePin,
  PIN_LETTERS,
} from './helpers/pin';
import { ipKey, minutesLeft, Wait } from './helpers/pin-brake';
import {
  pinFingerprint,
  revokeSessionsOf,
  v2PinFingerprint,
} from './pins.service';

/** 3 horas sin que el médico haga nada cierran su sesión (decisión del hospital). */
export const DOCTOR_INACTIVITY_MS = 3 * 60 * 60 * 1000;
export const SESSION_INACTIVE = 'session_inactive';
export const SESSION_CLOSED =
  'Tu sesión del consultorio se cerró. Escribe tu PIN para volver.';

/** Lo que el guard deja en `req.doctor`. */
export interface DoctorSession {
  sessionId: string;
  professionalId: string;
  businessId: string;
  name: string;
}

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** De dónde vino un intento de PIN (SPEC-17). */
export interface PinOrigin {
  device: string | null;
  ip: string | null;
  agent: string | null;
}

/** Entrada del médico con su PIN (SPEC-14; solo el PIN desde SPEC-37). */
@Injectable()
export class DoctorSessionService {
  constructor(
    @InjectRepository(ProfessionalSession)
    private readonly sessionRepository: Repository<ProfessionalSession>,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly appointments: AppointmentsService,
    private readonly tracker: DeviceTrackerService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
  ) {}

  /** El freno vive con lo que se sabe de los equipos (SPEC-17: el panel lo levanta). */
  private get brake() {
    return this.tracker.doctorBrake;
  }

  private get manager(): EntityManager {
    return this.sessionRepository.manager;
  }

  /**
   * Si este equipo está bloqueado: la pantalla lo pregunta al abrirse. Sin
   * código del negocio (SPEC-37) cuenta el freno por IP.
   */
  async lock(device: string | null, ip: string | null, businessCode?: string) {
    const key = businessCode
      ? this.brakeKey(await this.businessOf(businessCode), businessCode)
      : ipKey(ip);
    const wait = this.brake.waitFor(key, device);
    return { blockedUntil: wait ? new Date(wait.until).toISOString() : null };
  }

  /**
   * SPEC-37: con el PIN `AAA-999999` solo (único en la plataforma). Un PIN
   * viejo de 6 dígitos entra con el código del negocio durante la
   * transición (D2).
   */
  async login(
    input: { businessCode?: string; pin: string },
    origin: PinOrigin,
    response: Response,
  ) {
    const { device, ip } = origin;
    const attempt = normalizePin(input.pin);
    const legacy =
      !isV2Pin(attempt) &&
      !!input.businessCode?.trim() &&
      legacyAllowed(this.config.get<string>('LEGACY_ACCESS_UNTIL'), Date.now());
    const codeBusiness = legacy
      ? await this.businessOf(input.businessCode!)
      : null;
    const key = legacy
      ? this.brakeKey(codeBusiness, input.businessCode)
      : ipKey(ip);
    const wait = this.brake.waitFor(key, device);
    if (wait) throw this.blocked(wait, response);

    const pin = await this.pinOf(attempt, legacy ? codeBusiness : null);
    const professional =
      pin?.isActive && pin.professional?.isActive ? pin.professional : null;
    const business = professional
      ? await this.manager.findOne(Business, {
          where: { id: pin!.businessId, isActive: true },
          select: { id: true, timeZone: true, code: true, name: true },
        })
      : null;
    if (!business || !professional)
      return this.reject(key, origin, codeBusiness ?? null, attempt, response);

    // Con el PIN correcto el equipo queda de confianza, aunque hoy no atienda.
    this.brake.succeed(device);
    this.tracker.succeeded({
      businessId: business.id,
      gate: 'doctor',
      device,
      ip,
      name: professional.name,
    });
    const why = await this.appointments.whyCannotAttend(
      business.id,
      professional.id,
      todayIn(business.timeZone),
    );
    if (why) throw new BadRequestException(why);

    const token = randomBytes(32).toString('base64url');
    await this.manager.transaction(async (manager) => {
      // Una sesión por médico: el equipo anterior sale ya.
      await revokeSessionsOf(manager, professional.id);
      await manager.insert(ProfessionalSession, {
        businessId: business.id,
        professionalId: professional.id,
        tokenHash: hashToken(token),
        lastActivityAt: new Date(),
      });
    });
    // El canal en vivo del equipo anterior se corta ya (SPEC-18).
    this.realtime.closeDoctorChannels(professional.id);
    await this.securityEvents.record({
      businessId: business.id,
      type: EVENTS.ACCESO_POR_PIN,
      success: true,
      identifier: professional.name,
      ip,
      detail: { professionalId: professional.id },
    });
    const logo = await this.manager.findOne(BusinessLogo, {
      where: { businessId: business.id },
      select: { businessId: true, url: true },
    });
    return {
      token,
      professional: { id: professional.id, name: professional.name },
      business: {
        id: business.id,
        name: business.name,
        code: business.code,
        logoUrl: logo?.url ?? null,
      },
    };
  }

  /**
   * El PIN del intento: el nuevo por su huella global; el viejo, solo dentro
   * del negocio de su código (transición). Nunca dice por qué no está.
   */
  private async pinOf(attempt: string, legacyBusiness: Business | null) {
    if (isV2Pin(attempt))
      return this.manager.findOne(ProfessionalPin, {
        where: {
          fingerprint: v2PinFingerprint(this.secrets, attempt),
          format: 'v2',
        },
        relations: { professional: true },
      });
    if (legacyBusiness && isValidPin(attempt))
      return this.manager.findOne(ProfessionalPin, {
        where: {
          businessId: legacyBusiness.id,
          fingerprint: pinFingerprint(this.secrets, legacyBusiness.id, attempt),
          format: 'v1',
        },
        relations: { professional: true },
      });
    return null;
  }

  /** La sesión del token, o 401. Cierra la que pasó 3 horas sin uso. */
  async validate(token: string | null): Promise<DoctorSession> {
    const session = token
      ? await this.sessionRepository.findOne({
          where: { tokenHash: hashToken(token) },
          relations: { professional: true },
        })
      : null;
    if (!session || session.revokedAt || !session.professional?.isActive)
      throw new UnauthorizedException(SESSION_CLOSED);
    if (Date.now() - session.lastActivityAt.getTime() > DOCTOR_INACTIVITY_MS) {
      await this.sessionRepository.update(
        { id: session.id, revokedAt: IsNull() },
        { revokedAt: new Date() },
      );
      await this.securityEvents.record({
        businessId: session.businessId,
        type: EVENTS.SESION_MEDICO_INACTIVA,
        success: true,
        identifier: session.professional.name,
        detail: { professionalId: session.professionalId },
      });
      throw new UnauthorizedException({
        statusCode: HttpStatus.UNAUTHORIZED,
        code: SESSION_INACTIVE,
        message:
          'Tu sesión se cerró por 3 horas sin uso. Escribe tu PIN para volver.',
      });
    }
    return {
      sessionId: session.id,
      professionalId: session.professionalId,
      businessId: session.businessId,
      name: session.professional.name,
    };
  }

  /**
   * Si la sesión del canal en vivo sigue abierta (SPEC-18, regla 11). Cierra
   * la que pasó 3 horas sin uso, igual que `validate`. No cuenta como actividad.
   */
  async stillValid(sessionId: string): Promise<boolean> {
    const session = await this.sessionRepository.findOne({
      where: { id: sessionId },
      relations: { professional: true },
    });
    if (!session || session.revokedAt || !session.professional?.isActive)
      return false;
    if (Date.now() - session.lastActivityAt.getTime() <= DOCTOR_INACTIVITY_MS)
      return true;
    const closed = await this.sessionRepository.update(
      { id: session.id, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (closed.affected)
      await this.securityEvents.record({
        businessId: session.businessId,
        type: EVENTS.SESION_MEDICO_INACTIVA,
        success: true,
        identifier: session.professional.name,
        detail: { professionalId: session.professionalId },
      });
    return false;
  }

  /** Lo que hizo el médico: aleja el cierre por inactividad. */
  async touch(doctor: DoctorSession) {
    await this.sessionRepository.update(
      { id: doctor.sessionId, revokedAt: IsNull() },
      { lastActivityAt: new Date() },
    );
  }

  async logout(doctor: DoctorSession) {
    await this.sessionRepository.update(
      { id: doctor.sessionId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    this.realtime.closeDoctorChannels(doctor.professionalId);
  }

  private businessOf(code: string) {
    const normalized = (code ?? '').toLowerCase().trim();
    if (!normalized) return Promise.resolve(null);
    return this.manager.findOne(Business, {
      where: { code: normalized, isActive: true },
      select: { id: true, timeZone: true, code: true },
    });
  }

  /** El freno total es por negocio (D3); un código que no existe cuenta aparte. */
  private brakeKey(business: Business | null, code?: string) {
    return business ? business.id : `code:${(code ?? '').toLowerCase().trim()}`;
  }

  /** Siempre el mismo 401: no se delata si falló el negocio, el PIN o el médico. */
  private async reject(
    key: string,
    origin: PinOrigin,
    business: Business | null,
    attempt: string,
    response: Response,
  ): Promise<never> {
    const { device, ip } = origin;
    const result = this.brake.fail(key, device);
    // El 4º fallo seguido es el único que deja `remaining` en 0 (SPEC-14).
    const justBlocked = device !== null && result.remaining === 0;
    // SPEC-37: sin código, el fallo es del negocio de esa red (si es uno solo).
    const shownTo = business?.id ?? this.tracker.businessOfIp(ip);
    await this.tracker.failed({
      businessId: shownTo,
      gate: 'doctor',
      ...origin,
      similarTo:
        shownTo && device ? await this.similarTo(shownTo, attempt) : null,
      blockedUntil: justBlocked && result.wait ? result.wait.until : null,
    });
    await this.securityEvents.record({
      businessId: shownTo,
      type: EVENTS.ACCESO_POR_PIN,
      success: false,
      ip,
      detail: { reason: 'pin_incorrecto' },
    });
    if (result.tripped && result.tripped !== 'device')
      await this.securityEvents.record({
        businessId: result.tripped === 'server' ? null : shownTo,
        type: EVENTS.PIN_FRENO_GLOBAL,
        success: false,
        ip,
        detail: { scope: result.tripped },
      });
    if (result.wait) throw this.blocked(result.wait, response);
    const left = result.remaining;
    throw new UnauthorizedException(
      `PIN incorrecto. ${left === 1 ? 'Te queda 1 intento' : `Te quedan ${left} intentos`}.`,
    );
  }

  /**
   * El único médico activo del negocio con un PIN parecido al intento (pista
   * del panel, SPEC-17). Los PIN se descifran aquí y nunca salen.
   */
  private async similarTo(
    businessId: string,
    attempt: string,
  ): Promise<string | null> {
    const v2 = isV2Pin(attempt);
    if (!v2 && !isValidPin(attempt)) return null;
    const pins = await this.manager.find(ProfessionalPin, {
      where: {
        businessId,
        isActive: true,
        format: v2 ? 'v2' : 'v1',
        professional: { isActive: true },
      },
      relations: { professional: true },
    });
    // Con el PIN nuevo se comparan los dígitos de los que tienen esas iniciales.
    const letters = v2 ? attempt.slice(0, PIN_LETTERS) : '';
    const candidates = pins.flatMap((p) => {
      const pin = this.secrets.decrypt(p.encrypted);
      if (!pin || !p.professional) return [];
      if (v2 && !pin.startsWith(letters)) return [];
      return [
        { name: p.professional.name, pin: v2 ? pin.slice(PIN_LETTERS) : pin },
      ];
    });
    return onlySimilarTo(v2 ? attempt.slice(PIN_LETTERS) : attempt, candidates);
  }

  private blocked(wait: Wait, response: Response): HttpException {
    const now = Date.now();
    const minutes = minutesLeft(wait.until, now);
    response.setHeader(
      'Retry-After',
      String(Math.max(1, Math.ceil((wait.until - now) / 1000))),
    );
    return new HttpException(
      wait.scope === 'device'
        ? `Demasiados intentos en este equipo. Espera ${minutes} minutos y vuelve a intentarlo.`
        : wait.scope === 'ip'
          ? `Demasiados intentos desde esta red. Espera ${minutes} minutos y vuelve a intentarlo. Si ya entraste antes desde este equipo, puedes seguir intentándolo.`
          : `Demasiados intentos. Espera ${minutes} minutos y vuelve a intentarlo. Si ya entraste antes desde este equipo, puedes seguir intentándolo.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
