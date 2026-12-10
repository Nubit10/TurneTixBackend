import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { DataSource } from 'typeorm';
import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import { Business } from '../businesses/entities/business.entity';
import { ScreenGroupFilterService } from '../screen-groups/screen-group-filter.service';
import { ScreenGroupsService } from '../screen-groups/screen-groups.service';
import type { PinOrigin } from '../doctor-access/doctor-session.service';
import { minutesLeft, Wait } from '../doctor-access/helpers/pin-brake';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Screen } from './entities/screen.entity';
import {
  createScreenToken,
  isValidScreenPin,
  newScreenName,
  publishedAppVersion,
} from './helpers/screen-pin';
import { ScreensService } from './screens.service';

const WRONG_PIN =
  'PIN incorrecto. Revisa el número con el administrador (menú Televisores).';

const sameText = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Vincular un televisor con el código del negocio y su PIN (SPEC-20). Público. */
@Injectable()
export class ScreenLinkService {
  constructor(
    private readonly screens: ScreensService,
    private readonly tracker: DeviceTrackerService,
    private readonly securityEvents: SecurityEventsService,
    private readonly config: ConfigService,
    private readonly groups: ScreenGroupsService,
    private readonly groupFilter: ScreenGroupFilterService,
    private readonly dataSource: DataSource,
  ) {}

  private get brake() {
    return this.tracker.screenBrake;
  }

  /** Si este equipo está bloqueado, para que la pantalla del PIN arranque quieta. */
  async lock(device: string | null, businessCode?: string) {
    const business = businessCode
      ? await this.screens.businessOf(businessCode)
      : null;
    const wait = this.brake.waitFor(brakeKey(business, businessCode), device);
    return wait
      ? {
          blocked: true,
          until: new Date(wait.until).toISOString(),
          message: waitMessage(wait),
        }
      : { blocked: false };
  }

  async link(
    input: { businessCode: string; pin: string },
    origin: PinOrigin,
    response: Response,
  ) {
    const { device, ip } = origin;
    const business = await this.screens.businessOf(input.businessCode);
    const key = brakeKey(business, input.businessCode);
    const wait = this.brake.waitFor(key, device);
    if (wait) throw blocked(wait, response);

    const found =
      business && isValidScreenPin(input.pin)
        ? await this.whoseIs(business.id, input.pin)
        : null;
    if (!business || !found)
      return this.reject(key, origin, business, response);

    const { id, token, tokenHash } = createScreenToken();
    const screen = await this.save(business.id, {
      id,
      tokenHash,
      groupId: found.group?.id ?? null,
    });
    // Si el grupo se desactivó entre leer y guardar: PIN equivocado (regla 10).
    if (!screen) return this.reject(key, origin, business, response);
    if (screen.groupId) this.groupFilter.invalidate(business.id);
    this.brake.succeed(device);
    this.tracker.succeeded({
      businessId: business.id,
      gate: 'screen',
      device,
      ip,
      name: screen.name,
    });
    await this.securityEvents.record({
      businessId: business.id,
      type: EVENTS.PANTALLA_VINCULADA,
      success: true,
      identifier: screen.name,
      ip,
      detail: {
        pantallaId: screen.id,
        ...(screen.groupId ? { grupoId: screen.groupId } : {}),
      },
    });
    return { token, name: screen.name, groupName: found.group?.name ?? null };
  }

  /**
   * De quién es el PIN (SPEC-21, regla 9): PRIMERO los grupos activos (el PIN
   * general cedido tiene la misma huella que su grupo), después el PIN
   * general SIN ceder. Si no, null: PIN equivocado.
   */
  private async whoseIs(businessId: string, pin: string) {
    const hash = this.screens.pinHash(businessId, pin);
    const group = await this.groups.activeGroupOfPin(businessId, hash);
    if (group) return { group };
    const general = await this.screens.currentPin(businessId);
    if (!general || !sameText(general.pinHash, hash)) return null;
    if (await this.groups.cessionOf(general)) return null;
    return { group: null };
  }

  /** El televisor nuevo; con grupo, bloqueado para que no se desactive a la vez. */
  private async save(
    businessId: string,
    data: { id: string; tokenHash: string; groupId: string | null },
  ): Promise<Screen | null> {
    try {
      return await this.dataSource.transaction(async (m) => {
        if (data.groupId)
          await this.groups.lockActiveGroup(m, businessId, data.groupId);
        const linkedEver = await m.countBy(Screen, { businessId });
        return m.save(
          m.create(Screen, {
            ...data,
            businessId,
            name: newScreenName(linkedEver),
            lastConnectionAt: null,
            appVersion: null,
            revokedAt: null,
          }),
        );
      });
    } catch (error) {
      if (error instanceof HttpException) return null;
      throw error;
    }
  }

  /** D3: la última app publicada, para que el televisor avise si hay otra. */
  appVersion() {
    return publishedAppVersion({
      code: this.config.get<string>('SCREEN_APK_VERSION_CODE'),
      version: this.config.get<string>('SCREEN_APK_VERSION'),
      url: this.config.get<string>('SCREEN_APK_URL'),
    });
  }

  /** Siempre el mismo 401: no se delata si falló el negocio o el PIN. */
  private async reject(
    key: string,
    origin: PinOrigin,
    business: Pick<Business, 'id'> | null,
    response: Response,
  ): Promise<never> {
    const { device, ip } = origin;
    const result = this.brake.fail(key, device);
    const justBlocked = device !== null && result.remaining === 0;
    await this.tracker.failed({
      businessId: business?.id ?? null,
      gate: 'screen',
      ...origin,
      similarTo: null,
      blockedUntil: justBlocked && result.wait ? result.wait.until : null,
    });
    await this.securityEvents.record({
      businessId: business?.id ?? null,
      type: EVENTS.PANTALLA_VINCULADA,
      success: false,
      ip,
      detail: { motivo: 'pin_incorrecto' },
    });
    if (result.tripped && result.tripped !== 'device')
      await this.securityEvents.record({
        businessId:
          result.tripped === 'business' ? (business?.id ?? null) : null,
        type: EVENTS.PIN_FRENO_GLOBAL,
        success: false,
        ip,
        detail: { scope: result.tripped, puerta: 'screen' },
      });
    if (result.wait) throw blocked(result.wait, response);
    throw new UnauthorizedException(WRONG_PIN);
  }
}

/** El freno total es por negocio; un código que no existe cuenta aparte. */
function brakeKey(business: Pick<Business, 'id'> | null, code?: string) {
  return business ? business.id : `code:${(code ?? '').toLowerCase().trim()}`;
}

function waitMessage(wait: Wait) {
  const minutes = minutesLeft(wait.until, Date.now());
  return wait.scope === 'device'
    ? `Demasiados intentos en este televisor. Espera ${minutes} minutos y vuelve a intentarlo.`
    : `Hay demasiados intentos de vincular televisores. Espera ${minutes} minutos y vuelve a intentarlo.`;
}

function blocked(wait: Wait, response: Response): HttpException {
  response.setHeader(
    'Retry-After',
    String(Math.max(1, Math.ceil((wait.until - Date.now()) / 1000))),
  );
  return new HttpException(waitMessage(wait), HttpStatus.TOO_MANY_REQUESTS);
}
