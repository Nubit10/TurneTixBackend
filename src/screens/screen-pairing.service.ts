import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { IsNull, LessThan, MoreThan, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import type { PinOrigin } from '../doctor-access/doctor-session.service';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import type { CreateScreenDto } from './dto/screen.dto';
import {
  PAIRING_CODE_UNIQUE,
  ScreenPairing,
} from './entities/screen-pairing.entity';
import { ScreenDevice } from './entities/screen-device.entity';
import { Screen } from './entities/screen.entity';
import {
  drawPairingCode,
  isPairingCode,
  newPairingSecret,
  normalizePairingCode,
  PAIRING_CODE_INVALID,
  PAIRING_DRAWS,
  PAIRING_TTL_MS,
  pairingCodeInput,
  SlidingLimit,
} from './helpers/screen-pairing';
import { createScreenToken, hashSecret } from './helpers/screen-pin';
import { SCREEN_NOT_FOUND, ScreensService } from './screens.service';

const WINDOW_MS = 15 * 60 * 1000;
/** Códigos que puede pedir un televisor (o una IP sin `X-Device-Id`). */
export const PAIRING_REQUESTS = 10;
/** Códigos equivocados que puede escribir un usuario del panel. */
export const PAIRING_FAILS = 10;
const PAIRING_NOT_FOUND = 'Ese vínculo ya no existe. Pide otro código.';

const sameHash = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Vincular un televisor sin escribir nada en él (SPEC-37): el televisor pide
 * un código y lo muestra; el administrador lo escribe en el panel; el
 * televisor pregunta cada 3 s (D4) y recibe su token una sola vez. El negocio
 * sale de la sesión del administrador.
 */
@Injectable()
export class ScreenPairingService {
  private readonly logger = new Logger(ScreenPairingService.name);
  private readonly requests = new SlidingLimit(PAIRING_REQUESTS, WINDOW_MS);
  private readonly panelFails = new SlidingLimit(PAIRING_FAILS, WINDOW_MS);

  constructor(
    @InjectRepository(ScreenPairing)
    private readonly pairingRepository: Repository<ScreenPairing>,
    @InjectRepository(Screen)
    private readonly screenRepository: Repository<Screen>,
    private readonly screens: ScreensService,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly tracker: DeviceTrackerService,
  ) {}

  // --- El televisor (público) ---

  /** Un código nuevo; el que este televisor tenía pendiente deja de servir. */
  async request(origin: PinOrigin, response: Response) {
    const key = origin.device ?? `ip:${origin.ip ?? 'sin-ip'}`;
    const wait = this.requests.waitFor(key);
    if (wait !== null)
      throw tooMany(
        response,
        wait,
        'Este televisor pidió demasiados códigos. Espera unos minutos y vuelve a intentarlo.',
      );
    this.requests.hit(key);
    await this.pairingRepository.delete({
      expiresAt: LessThan(new Date()),
      screenId: IsNull(),
    });
    if (origin.device)
      await this.pairingRepository.delete({
        deviceId: origin.device,
        screenId: IsNull(),
      });

    const secret = newPairingSecret();
    for (let draw = 0; draw < PAIRING_DRAWS; draw += 1) {
      const code = drawPairingCode();
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      try {
        const saved = await this.pairingRepository.save(
          this.pairingRepository.create({
            codeHash: this.codeHash(code),
            secretHash: hashSecret(secret),
            deviceId: origin.device,
            agent: origin.agent?.slice(0, 300) ?? null,
            ip: origin.ip,
            expiresAt,
            screenId: null,
            tokenEncrypted: null,
            linkedAt: null,
          }),
        );
        return {
          pairingId: saved.id,
          code,
          expiresAt: expiresAt.toISOString(),
          secret,
        };
      } catch (error) {
        // Salió un código vigente de otro televisor: otro sorteo.
        if (isUniqueViolation(error, PAIRING_CODE_UNIQUE)) continue;
        throw error;
      }
    }
    throw new HttpException(
      'No se pudo dar un código libre. Vuelve a intentarlo.',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  /** Lo que pregunta el televisor cada 3 s. El token sale UNA sola vez. */
  async status(id: string, secret: string | undefined) {
    const pairing = await this.pairingRepository.findOneBy({ id });
    if (
      !pairing ||
      !secret ||
      secret.length > 100 ||
      !sameHash(pairing.secretHash, hashSecret(secret))
    )
      throw new NotFoundException(PAIRING_NOT_FOUND);

    if (pairing.screenId && pairing.tokenEncrypted) {
      const token = this.secrets.decrypt(pairing.tokenEncrypted);
      // Borrar primero: si dos preguntas llegan juntas, solo una lo entrega.
      const gone = await this.pairingRepository.delete({ id: pairing.id });
      if (!gone.affected || !token)
        throw new NotFoundException(PAIRING_NOT_FOUND);
      const screen = await this.screenRepository.findOne({
        where: { id: pairing.screenId },
        relations: { room: true },
      });
      if (!screen) throw new NotFoundException(PAIRING_NOT_FOUND);
      const device = pairing.screenDeviceId
        ? await this.screenRepository.manager.findOneBy(ScreenDevice, {
            id: pairing.screenDeviceId,
          })
        : null;
      return {
        status: 'linked' as const,
        token,
        screen: {
          id: screen.id,
          name: screen.name,
          roomName: screen.room?.name ?? '',
          floor: screen.room?.floor ?? null,
        },
        device: device ? { id: device.id, name: device.name } : null,
      };
    }
    if (pairing.expiresAt.getTime() <= Date.now()) {
      await this.pairingRepository.delete({ id: pairing.id });
      return { status: 'expired' as const };
    }
    return {
      status: 'waiting' as const,
      expiresAt: pairing.expiresAt.toISOString(),
    };
  }

  // --- El panel (sección `screens`) ---

  /** Crea el televisor en la sala y le vincula el aparato del código. */
  async pairToRoom(
    user: AuthenticatedUser,
    roomId: string,
    dto: CreateScreenDto & { code: string; deviceName?: string },
    ip: string | null,
    response: Response,
  ) {
    const pairing = await this.claim(user, dto.code, response);
    let screenId: string;
    try {
      const create: CreateScreenDto = {
        name: dto.name,
        show: dto.show,
        officeIds: dto.officeIds,
        showAdmissions: dto.showAdmissions,
        presentation: dto.presentation,
      };
      screenId = (await this.screens.create(user, roomId, create, ip)).screen
        .id;
    } catch (error) {
      // No se pudo crear (nombre repetido, sala…): el código sigue sirviendo.
      await this.release(pairing);
      throw error;
    }
    return this.link(user, pairing, screenId, ip, dto.deviceName);
  }

  /** Agrega un aparato a un televisor que ya existe (SPEC-38). */
  async pairToScreen(
    user: AuthenticatedUser,
    screenId: string,
    code: string,
    ip: string | null,
    response: Response,
    deviceName?: string,
  ) {
    const businessId = requireBusiness(user);
    const exists = await this.screenRepository.existsBy({
      id: screenId,
      businessId,
    });
    if (!exists) throw new NotFoundException(SCREEN_NOT_FOUND);
    // Antes de gastar el código: con el tope lleno, el código sigue sirviendo.
    await this.screens.ensureRoomForDevice(screenId);
    const pairing = await this.claim(user, code, response);
    try {
      return await this.link(user, pairing, screenId, ip, deviceName);
    } catch (error) {
      await this.release(pairing);
      throw error;
    }
  }

  /** Los vínculos viejos se borran solos. */
  @Cron(CronExpression.EVERY_HOUR)
  async purge() {
    try {
      await this.pairingRepository.delete({
        expiresAt: LessThan(new Date(Date.now() - 60 * 60 * 1000)),
      });
      await this.pairingRepository.delete({
        expiresAt: LessThan(new Date()),
        screenId: IsNull(),
      });
    } catch (error) {
      this.logger.error('No se pudieron borrar los vínculos vencidos', error);
    }
  }

  // --- Por dentro ---

  private codeHash(code: string) {
    return this.secrets.fingerprint(pairingCodeInput(code));
  }

  /**
   * El vínculo vigente de ese código, ya reservado para este usuario (nadie
   * más puede usarlo). 400 si no sirve; 10 fallos → 429.
   */
  private async claim(
    user: AuthenticatedUser,
    raw: string,
    response: Response,
  ): Promise<ScreenPairing & { codeHash: string }> {
    const key = user.id;
    const wait = this.panelFails.waitFor(key);
    if (wait !== null)
      throw tooMany(
        response,
        wait,
        'Escribiste demasiados códigos equivocados. Espera unos minutos y vuelve a intentarlo.',
      );
    const code = normalizePairingCode(raw);
    const codeHash = isPairingCode(code) ? this.codeHash(code) : null;
    const pairing = codeHash
      ? await this.pairingRepository.findOneBy({
          codeHash,
          screenId: IsNull(),
          expiresAt: MoreThan(new Date()),
        })
      : null;
    const taken = pairing
      ? await this.pairingRepository.update(
          { id: pairing.id, codeHash: codeHash!, screenId: IsNull() },
          { codeHash: null },
        )
      : null;
    if (!pairing || !taken?.affected) {
      this.panelFails.hit(key);
      throw new BadRequestException(PAIRING_CODE_INVALID);
    }
    return { ...pairing, codeHash: codeHash! };
  }

  private async release(pairing: ScreenPairing & { codeHash: string }) {
    await this.pairingRepository
      .update(
        { id: pairing.id, codeHash: IsNull(), screenId: IsNull() },
        { codeHash: pairing.codeHash },
      )
      .catch(() => undefined);
  }

  /** Token nuevo para un aparato más del televisor (SPEC-38, regla 10). */
  private async link(
    user: AuthenticatedUser,
    pairing: ScreenPairing,
    screenId: string,
    ip: string | null,
    deviceName?: string,
  ) {
    const businessId = requireBusiness(user);
    const screen = await this.screenRepository.findOneByOrFail({
      id: screenId,
      businessId,
    });
    const deviceId = randomUUID();
    const { token, tokenHash } = createScreenToken(deviceId);
    const added = await this.screens.addDevice(
      screen,
      { id: deviceId, tokenHash },
      {
        name: deviceName ?? null,
        agent: pairing.agent,
        ip: pairing.ip,
        linkedBy: user.id,
      },
    );
    const linkedAt = added.linkedAt;
    await this.pairingRepository.update(
      { id: pairing.id },
      {
        screenId: screen.id,
        screenDeviceId: added.id,
        tokenEncrypted: this.secrets.encrypt(token),
        linkedAt,
      },
    );
    this.tracker.succeeded({
      businessId,
      gate: 'screen',
      device: pairing.deviceId,
      ip: pairing.ip,
      name: screen.name,
    });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PANTALLA_VINCULADA,
      success: true,
      identifier: screen.name,
      detail: {
        pantallaId: screen.id,
        aparatoId: added.id,
        porCodigo: true,
        ipTelevisor: pairing.ip,
        equipo: pairing.agent,
      },
    });
    return {
      screen: await this.screens.publicOf(businessId, screen.id),
      device: {
        id: added.id,
        name: added.name,
        agent: pairing.agent,
        ip: pairing.ip,
        linkedAt: linkedAt.toISOString(),
      },
    };
  }
}

function tooMany(response: Response, waitMs: number, message: string) {
  response.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
  return new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
}
