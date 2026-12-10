import {
  BadRequestException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { timingSafeEqual } from 'node:crypto';
import { DataSource, IsNull, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { RealtimeService } from '../realtime/realtime.service';
import { ScreenGroupFilterService } from '../screen-groups/screen-group-filter.service';
import { ScreenGroupsService } from '../screen-groups/screen-groups.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import { ScreenPin } from './entities/screen-pin.entity';
import { Screen } from './entities/screen.entity';
import {
  appVersionOf,
  drawScreenPin,
  hashSecret,
  readScreenToken,
  screenPinInput,
  shouldNoteConnection,
} from './helpers/screen-pin';

export const SCREEN_NOT_LINKED =
  'Ese televisor ya no está vinculado. Vuelve a cargar la lista.';
const NO_FREE_PIN = 'No se encontró un PIN libre. Vuelve a intentarlo.';
export const SCREEN_UNLINKED_CODE = 'screen_unlinked';
const SCREEN_UNLINKED_MESSAGE =
  'Este televisor no está vinculado. Escribe el PIN que te dé el administrador.';

/** Lo que el guard deja en `req.screen`. */
export interface ScreenSession {
  screenId: string;
  businessId: string;
  name: string;
  lastConnectionAt: Date | null;
  appVersion: string | null;
}

const sameHash = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** El PIN de los televisores, el panel y la sesión del televisor (SPEC-20). */
@Injectable()
export class ScreensService {
  constructor(
    @InjectRepository(Screen)
    private readonly screenRepository: Repository<Screen>,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
    private readonly groups: ScreenGroupsService,
    private readonly groupFilter: ScreenGroupFilterService,
  ) {}

  // --- El panel ---

  async list(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const [screens, pin] = await Promise.all([
      this.screenRepository.find({
        where: { businessId, revokedAt: IsNull() },
        order: { createdAt: 'DESC' },
      }),
      this.currentPin(businessId),
    ]);
    const connected = this.realtime.connectedScreens();
    const cession = pin ? await this.groups.cessionOf(pin) : null;
    return {
      screens: screens.map((s) => toPublicScreen(s, connected.has(s.id))),
      pin: pin
        ? {
            pin: this.secrets.decrypt(pin.pinEncrypted),
            createdAt: pin.createdAt.toISOString(),
            // SPEC-21 D1: si pasó a un grupo, ya no muestra todo.
            cededTo: cession?.cededTo ?? null,
            cededInUse: cession?.cededInUse ?? false,
          }
        : null,
    };
  }

  /** Crea o cambia el PIN; los ya vinculados siguen con su sesión (regla 2). */
  async createPin(user: AuthenticatedUser, ip: string | null) {
    const businessId = requireBusiness(user);
    // Nunca el PIN de un grupo (SPEC-21, regla 7), ni de uno desactivado.
    const taken = new Set(await this.groups.groupPinHashes(businessId));
    let pin = drawScreenPin();
    for (let i = 0; taken.has(this.pinHash(businessId, pin)); i += 1) {
      if (i >= 200) throw new BadRequestException(NO_FREE_PIN);
      pin = drawScreenPin();
    }
    const created = await this.dataSource.transaction(async (m) => {
      await m.update(
        ScreenPin,
        { businessId, cancelledAt: IsNull() },
        { cancelledAt: new Date() },
      );
      return m.save(
        m.create(ScreenPin, {
          businessId,
          pinHash: this.pinHash(businessId, pin),
          pinEncrypted: this.secrets.encrypt(pin),
          createdBy: user.id,
        }),
      );
    });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PANTALLA_PIN_CREADO,
      success: true,
    });
    return { pin, createdAt: created.createdAt.toISOString() };
  }

  async rename(
    user: AuthenticatedUser,
    id: string,
    name: string,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const result = await this.screenRepository.update(
      { id, businessId, revokedAt: IsNull() },
      { name },
    );
    if (!result.affected) throw new NotFoundException(SCREEN_NOT_LINKED);
    const screen = await this.screenRepository.findOneByOrFail({ id });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PANTALLA_RENOMBRADA,
      success: true,
      identifier: screen.name,
      detail: { pantallaId: id },
    });
    return toPublicScreen(screen, this.realtime.connectedScreens().has(id));
  }

  /** El token muere y el canal se corta en el acto (regla 12). */
  async unlink(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const result = await this.screenRepository.update(
      { id, businessId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    if (!result.affected) throw new NotFoundException(SCREEN_NOT_LINKED);
    // Después de escribir: si reconecta en este instante, su token ya no vale.
    this.realtime.closeScreenChannels(id);
    const screen = await this.screenRepository.findOneByOrFail({ id });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PANTALLA_DESVINCULADA,
      success: true,
      identifier: screen.name,
      detail: { pantallaId: id },
    });
    return { ok: true };
  }

  /**
   * Mueve el televisor a un grupo activo o lo deja sin grupo (SPEC-21, regla
   * 16). No toca su token ni corta su canal: se le avisa que pida su foto.
   */
  async assignGroup(
    user: AuthenticatedUser,
    id: string,
    groupId: string | null,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const screen = await this.dataSource.transaction(async (m) => {
      const found = await m.findOne(Screen, {
        where: { id, businessId, revokedAt: IsNull() },
      });
      if (!found) throw new NotFoundException(SCREEN_NOT_LINKED);
      if (groupId) await this.groups.lockActiveGroup(m, businessId, groupId);
      await m.update(Screen, { id }, { groupId });
      return found;
    });
    this.groupFilter.invalidate(businessId);
    this.realtime.publish(businessId, { type: 'board.changed' });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PANTALLA_GRUPO_CAMBIADO,
      success: true,
      identifier: screen.name,
      detail: { pantallaId: id, grupoId: groupId },
    });
    return { groupId };
  }

  // --- Lo que usa la vinculación ---

  currentPin(businessId: string) {
    return this.dataSource.manager.findOne(ScreenPin, {
      where: { businessId, cancelledAt: IsNull() },
    });
  }

  pinHash(businessId: string, pin: string) {
    return this.secrets.fingerprint(screenPinInput(businessId, pin));
  }

  // --- La sesión del televisor ---

  /** El televisor del token, o 401 `screen_unlinked` (regla 8). */
  async validate(token: string | null): Promise<ScreenSession> {
    const read = readScreenToken(token);
    const screen = read
      ? await this.screenRepository.findOne({
          where: { id: read.id },
          relations: { business: true },
        })
      : null;
    if (
      !read ||
      !screen ||
      screen.revokedAt ||
      !screen.business?.isActive ||
      !sameHash(screen.tokenHash, hashSecret(read.secret))
    )
      throw new UnauthorizedException({
        statusCode: HttpStatus.UNAUTHORIZED,
        code: SCREEN_UNLINKED_CODE,
        message: SCREEN_UNLINKED_MESSAGE,
      });
    return {
      screenId: screen.id,
      businessId: screen.businessId,
      name: screen.name,
      lastConnectionAt: screen.lastConnectionAt,
      appVersion: screen.appVersion,
    };
  }

  /** Al abrir el canal (regla 13). Nunca retrasa ni tumba el canal. */
  noteConnection(screen: ScreenSession, agent: string | null): void {
    const now = new Date();
    const appVersion = appVersionOf(agent);
    if (
      !shouldNoteConnection(
        { at: screen.lastConnectionAt, appVersion: screen.appVersion },
        now,
        appVersion,
      )
    )
      return;
    void this.screenRepository
      .update(
        { id: screen.screenId, revokedAt: IsNull() },
        { lastConnectionAt: now, ...(appVersion ? { appVersion } : {}) },
      )
      .catch(() => undefined);
  }

  /** Para la vinculación: el negocio activo de ese código, o null. */
  businessOf(code: string) {
    const normalized = (code ?? '').toLowerCase().trim();
    if (!normalized) return Promise.resolve(null);
    return this.dataSource.manager.findOne(Business, {
      where: { code: normalized, isActive: true },
      select: { id: true, code: true },
    });
  }
}

export function toPublicScreen(screen: Screen, connected: boolean) {
  return {
    id: screen.id,
    name: screen.name,
    createdAt: screen.createdAt.toISOString(),
    lastConnectionAt: screen.lastConnectionAt?.toISOString() ?? null,
    appVersion: screen.appVersion,
    groupId: screen.groupId,
    connected,
  };
}
