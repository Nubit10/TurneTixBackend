import { randomUUID } from 'node:crypto';
import {
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { DeviceTrackerService } from '../blocked-devices/device-tracker.service';
import { Business } from '../businesses/entities/business.entity';
import type { PinOrigin } from '../doctor-access/doctor-session.service';
import { legacyAllowed } from '../doctor-access/helpers/pin';
import { minutesLeft, Wait } from '../doctor-access/helpers/pin-brake';
import { InFlight } from '../security/helpers/in-flight';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import {
  createScreenToken,
  isValidScreenPin,
  publishedAppVersion,
} from './helpers/screen-pin';
import { ScreensService } from './screens.service';

export const LINK_GONE =
  'Los televisores ahora se vinculan con el código que muestra la pantalla, desde el panel.';

const LINKS_AT_ONCE = 3;
const WRONG_PIN =
  'PIN incorrecto. Revisa el número con el administrador (menú Televisores).';

/**
 * Conectar el aparato a un televisor con el código del negocio y el PIN de
 * ESE televisor (SPEC-30, regla 13; freno de SPEC-20). Público.
 */
@Injectable()
export class ScreenLinkService {
  constructor(
    private readonly screens: ScreensService,
    private readonly tracker: DeviceTrackerService,
    private readonly securityEvents: SecurityEventsService,
    private readonly config: ConfigService,
  ) {}

  private readonly checking = new InFlight();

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
    // SPEC-37, regla 12: la vinculación vieja sirve solo en la transición.
    if (
      !legacyAllowed(this.config.get<string>('LEGACY_ACCESS_UNTIL'), Date.now())
    )
      throw new GoneException(LINK_GONE);
    const business = await this.screens.businessOf(input.businessCode);
    const key = brakeKey(business, input.businessCode);
    const wait = this.brake.waitFor(key, origin.device);
    if (wait) throw blocked(wait, response);
    // El PIN viejo son mil combinaciones: mandadas a la vez, casi todas pasaban
    // antes de contar el primer fallo (SPEC-57).
    if (this.checking.of(key) >= LINKS_AT_ONCE)
      throw blocked(
        { scope: 'business', until: Date.now() + 60_000 },
        response,
      );
    return this.checking.run(key, () =>
      this.linkNow(input, origin, business, key, response),
    );
  }

  private async linkNow(
    input: { businessCode: string; pin: string },
    origin: PinOrigin,
    business: Awaited<ReturnType<ScreensService['businessOf']>>,
    key: string,
    response: Response,
  ) {
    const { device, ip } = origin;
    const screen =
      business && isValidScreenPin(input.pin)
        ? await this.screens.screenOfPin(
            business.id,
            this.screens.pinHash(business.id, input.pin),
          )
        : null;
    if (!business || !screen)
      return this.reject(key, origin, business, response);

    // SPEC-38: agrega un aparato (400 si ya tiene todos).
    const deviceId = randomUUID();
    const { token, tokenHash } = createScreenToken(deviceId);
    const added = await this.screens.addDevice(
      screen,
      { id: deviceId, tokenHash },
      { agent: origin.agent ?? null, ip, linkedBy: null },
    );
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
      detail: { pantallaId: screen.id, aparatoId: added.id, conPin: true },
    });
    return {
      token,
      screenId: screen.id,
      device: { id: added.id, name: added.name },
      name: screen.name,
      roomName: screen.room?.name ?? '',
      floor: screen.room?.floor ?? null,
    };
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
