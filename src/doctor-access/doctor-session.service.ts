import { RealtimeService } from '../realtime/realtime.service';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';
import { EntityManager, IsNull, Repository } from 'typeorm';
import { AppointmentsService } from '../appointments/appointments.service';
import { todayIn } from '../appointments/helpers/local-time';
import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import { onlySimilarTo } from '../blocked-devices/helpers/similar-pin';
import { Business } from '../businesses/entities/business.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import { ProfessionalPin } from './entities/professional-pin.entity';
import { ProfessionalSession } from './entities/professional-session.entity';
import { isValidPin } from './helpers/pin';
import { minutesLeft, Wait } from './helpers/pin-brake';
import { pinFingerprint, revokeSessionsOf } from './pins.service';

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

/** Entrada del médico con el código del negocio y su PIN (SPEC-14). */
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
  ) {}

  /** El freno vive con lo que se sabe de los equipos (SPEC-17: el panel lo levanta). */
  private get brake() {
    return this.tracker.doctorBrake;
  }

  private get manager(): EntityManager {
    return this.sessionRepository.manager;
  }

  /** Si este equipo está bloqueado: la pantalla lo pregunta al abrirse. */
  async lock(device: string | null, businessCode?: string) {
    const business = businessCode ? await this.businessOf(businessCode) : null;
    const wait = this.brake.waitFor(
      this.brakeKey(business, businessCode),
      device,
    );
    return { blockedUntil: wait ? new Date(wait.until).toISOString() : null };
  }

  async login(
    input: { businessCode: string; pin: string },
    origin: PinOrigin,
    response: Response,
  ) {
    const { device, ip } = origin;
    const business = await this.businessOf(input.businessCode);
    const key = this.brakeKey(business, input.businessCode);
    const wait = this.brake.waitFor(key, device);
    if (wait) throw this.blocked(wait, response);

    const pin =
      business && isValidPin(input.pin)
        ? await this.manager.findOne(ProfessionalPin, {
            where: {
              businessId: business.id,
              fingerprint: pinFingerprint(this.secrets, business.id, input.pin),
            },
            relations: { professional: true },
          })
        : null;
    const professional =
      pin?.isActive && pin.professional?.isActive ? pin.professional : null;
    if (!business || !professional)
      return this.reject(key, origin, business, input.pin, response);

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
    return {
      token,
      professional: { id: professional.id, name: professional.name },
    };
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
    await this.tracker.failed({
      businessId: business?.id ?? null,
      gate: 'doctor',
      ...origin,
      similarTo:
        business && device ? await this.similarTo(business.id, attempt) : null,
      blockedUntil: justBlocked && result.wait ? result.wait.until : null,
    });
    await this.securityEvents.record({
      businessId: business?.id ?? null,
      type: EVENTS.ACCESO_POR_PIN,
      success: false,
      ip,
      detail: { reason: 'pin_incorrecto' },
    });
    if (result.tripped && result.tripped !== 'device')
      await this.securityEvents.record({
        businessId:
          result.tripped === 'business' ? (business?.id ?? null) : null,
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
    if (!isValidPin(attempt)) return null;
    const pins = await this.manager.find(ProfessionalPin, {
      where: { businessId, isActive: true, professional: { isActive: true } },
      relations: { professional: true },
    });
    const candidates = pins.flatMap((p) => {
      const pin = this.secrets.decrypt(p.encrypted);
      return pin && p.professional ? [{ name: p.professional.name, pin }] : [];
    });
    return onlySimilarTo(attempt, candidates);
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
        : `Demasiados intentos. Espera ${minutes} minutos y vuelve a intentarlo. Si ya entraste antes desde este equipo, puedes seguir intentándolo.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
