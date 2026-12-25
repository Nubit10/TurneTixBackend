import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { timingSafeEqual } from 'node:crypto';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { BusinessMedia } from '../media/entities/business-media.entity';
import { MediaKind } from '../media/interfaces/media-kind';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { PlanLimitsService } from '../plan-limits/plan-limits.service';
import { RealtimeService } from '../realtime/realtime.service';
import { Room } from '../rooms/entities/room.entity';
import {
  checkShow,
  nameKeyOf,
  NOTHING_SHOWN,
  sanitizeName,
  addsWhatItLacks,
  showsNothing,
  uncoveredOffices,
} from '../screen-filter/helpers/coverage';
import {
  cleanPresentation,
  type Presentation,
  presentationProblem,
  storedPresentation,
} from '../screen-filter/helpers/presentation';
import { ScreenFilterService } from '../screen-filter/screen-filter.service';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import type {
  CreateScreenDto,
  DisplayDto,
  PresentationBodyDto,
  UpdateDeviceDto,
  UpdateScreenDto,
} from './dto/screen.dto';
import {
  MAX_DEVICES_PER_SCREEN,
  ScreenDevice,
} from './entities/screen-device.entity';
import { ScreenOffice } from './entities/screen-office.entity';
import { ScreenShow } from './interfaces/screen-show';
import {
  SCREEN_NAME_UNIQUE,
  SCREEN_PIN_UNIQUE,
  Screen,
} from './entities/screen.entity';
import {
  cleanLayout,
  defaultLayout,
  isAdsOnly,
  layoutOf,
  layoutProblem,
  mediaOf,
  mediaProblem,
  pickMedia,
  type ScreenLayout,
  type StoredMedia,
} from './helpers/screen-display';
import {
  appVersionOf,
  drawScreenPin,
  hashSecret,
  readScreenToken,
  screenPinInput,
  shouldNoteConnection,
} from './helpers/screen-pin';

export const SCREEN_NOT_FOUND =
  'Ese televisor ya no existe. Vuelve a cargar la lista.';
export const ROOM_NOT_FOUND = 'La sala indicada no existe.';
const NO_FREE_PIN = 'No se encontró un PIN libre. Vuelve a intentarlo.';
const NOTHING_TO_CHANGE = 'Indica qué quieres cambiar del televisor.';
const NOTHING_TO_SHOW = 'Indica el diseño, el contenido o los dos.';
export const MAX_SCREENS = 300;
const TOO_MANY_SCREENS = `Llegaste al máximo de ${MAX_SCREENS} televisores.`;
const DRAW_ATTEMPTS = 200;
export const SCREEN_UNLINKED_CODE = 'screen_unlinked';
export const DEVICE_NOT_FOUND =
  'Ese dispositivo ya no está vinculado. Vuelve a cargar la lista.';
export const TOO_MANY_DEVICES = `Este televisor ya tiene ${MAX_DEVICES_PER_SCREEN} dispositivos. Desvincula uno para agregar otro.`;
const DESK_AS_OFFICE =
  'Uno de los elegidos es una ventanilla: sale en el televisor al mostrar ventanillas.';
const NOTHING_TO_CHANGE_DEVICE = 'Indica qué quieres cambiar del dispositivo.';
const repeatedDeviceName = (name: string) =>
  `Este televisor ya tiene un dispositivo llamado "${sanitizeName(name)}".`;
const SCREEN_UNLINKED_MESSAGE =
  'Este televisor no está vinculado. Vincúlalo desde el panel con el código que muestra la pantalla.';

const repeatedScreenName = (name: string) =>
  `Ya hay un televisor llamado "${sanitizeName(name)}" en esta sala.`;

export const SCREEN_RELATIONS = { offices: true, devices: true } as const;

/** Lo que el guard deja en `req.screen`: el dispositivo y su televisor. */
export interface ScreenSession {
  screenId: string;
  deviceId: string;
  deviceName: string;
  /** D5: si este aparato dice el llamado en voz alta. */
  voice: boolean;
  businessId: string;
  name: string;
  lastConnectionAt: Date | null;
  appVersion: string | null;
}

/** Un aparato como lo ve el panel (SPEC-38). */
export interface PublicDevice {
  id: string;
  name: string;
  voice: boolean;
  linkedAt: string;
  connected: boolean;
  lastConnectionAt: string | null;
  appVersion: string | null;
  agent: string | null;
  ip: string | null;
}

/** Un televisor como lo ve el panel (SPEC-30 `RoomScreen`). */
export interface PublicScreen {
  id: string;
  roomId: string;
  name: string;
  position: number;
  pin: string | null;
  /** Qué consultorios muestra (SPEC-38) y, con `offices`, cuáles. */
  show: ScreenShow;
  officeIds: string[];
  /** SPEC-41: si muestra las ventanillas de admisión de su sala. */
  showAdmissions: boolean;
  /** Sus aparatos, del más viejo al más nuevo. */
  devices: PublicDevice[];
  connectedDevices: number;
  presentation: Presentation | null;
  layout: ScreenLayout;
  media: StoredMedia;
  /** SPEC-35: sin Turnos, solo publicidad. */
  adsOnly: boolean;
  createdAt: string;
}

const sameHash = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Los TELEVISORES (SPEC-30 y 31): el panel (crear en una sala, qué muestra,
 * PIN, desconectar, borrar, diseño) y la sesión del aparato conectado. El
 * negocio sale siempre del token.
 */
@Injectable()
export class ScreensService {
  private readonly logger = new Logger(ScreensService.name);

  constructor(
    @InjectRepository(Screen)
    private readonly screenRepository: Repository<Screen>,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
    private readonly filter: ScreenFilterService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  // --- El panel ---

  /** Los televisores del negocio, por sala y en su orden (para `GET /rooms`). */
  async publicByRoom(businessId: string): Promise<Map<string, PublicScreen[]>> {
    const screens = await this.screenRepository.find({
      where: { businessId },
      relations: SCREEN_RELATIONS,
      order: { position: 'ASC', createdAt: 'ASC' },
    });
    const byRoom = new Map<string, PublicScreen[]>();
    for (const s of screens)
      byRoom.set(s.roomId, [...(byRoom.get(s.roomId) ?? []), this.toPublic(s)]);
    return byRoom;
  }

  /** Crea el televisor en la sala, con su PIN (reglas 6–8). */
  async create(
    user: AuthenticatedUser,
    roomId: string,
    dto: CreateScreenDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    await this.planLimits.assertCanCreate(businessId, 'televisores');
    await this.roomOf(this.dataSource.manager, businessId, roomId);
    if ((await this.screenRepository.countBy({ businessId })) >= MAX_SCREENS)
      throw new BadRequestException(TOO_MANY_SCREENS);
    await this.ensureNameFree(roomId, dto.name);
    const { show, officeIds } = await this.validShow(
      businessId,
      dto.show ?? ScreenShow.ROOM,
      dto.officeIds,
    );
    const showAdmissions = dto.showAdmissions ?? true;
    if (showsNothing(show, showAdmissions))
      throw new BadRequestException(NOTHING_SHOWN);
    const presentation = await this.validPresentation(
      businessId,
      dto.presentation,
    );
    const pin = await this.drawFreePin(businessId);
    let id: string;
    try {
      id = await this.dataSource.transaction(async (m) => {
        const screen = await m.save(
          m.create(Screen, {
            businessId,
            roomId,
            name: dto.name,
            nameKey: nameKeyOf(dto.name),
            position: await this.nextPosition(m, roomId),
            pinHash: this.pinHash(businessId, pin),
            pinEncrypted: this.secrets.encrypt(pin),
            show,
            showAdmissions,
            presentation: presentation ?? null,
            layout: null,
            media: null,
            createdBy: user.id,
          }),
        );
        await this.writeOffices(m, screen.id, officeIds);
        return screen.id;
      });
    } catch (error) {
      this.dbError(error, dto.name);
    }
    this.changed(businessId, [id]);
    const screen = await this.publicOf(businessId, id);
    await this.record(user, ip, EVENTS.PANTALLA_CREADA, screen.name, {
      pantallaId: id,
      salaId: roomId,
    });
    return { screen, pin };
  }

  /** Varios cambios a la vez, al menos uno (regla 10). */
  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateScreenDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const keys = (
      [
        'name',
        'roomId',
        'show',
        'officeIds',
        'showAdmissions',
        'presentation',
      ] as const
    ).filter((k) => dto[k] !== undefined);
    if (keys.length === 0) throw new BadRequestException(NOTHING_TO_CHANGE);
    const screen = await this.screenOf(businessId, id);
    const roomId = dto.roomId ?? screen.roomId;
    const moved = roomId !== screen.roomId;
    if (moved) await this.roomOf(this.dataSource.manager, businessId, roomId);
    const name = dto.name ?? screen.name;
    if (moved || dto.name !== undefined)
      await this.ensureNameFree(roomId, name, id);

    // Elegir consultorios sin mandarlos: se quedan los que tenía.
    const show = dto.show ?? screen.show;
    const showAdmissions = dto.showAdmissions ?? screen.showAdmissions;
    if (showsNothing(show, showAdmissions))
      throw new BadRequestException(NOTHING_SHOWN);
    const lacking = addsWhatItLacks(screen, { show, showAdmissions });
    if (lacking) throw new BadRequestException(lacking);
    const keepChosen =
      dto.officeIds === undefined &&
      show === ScreenShow.OFFICES &&
      screen.show === ScreenShow.OFFICES;
    const officeIds =
      dto.show === undefined && dto.officeIds === undefined
        ? undefined
        : keepChosen
          ? undefined
          : (await this.validShow(businessId, show, dto.officeIds)).officeIds;
    const presentation =
      dto.presentation === undefined
        ? undefined
        : await this.validPresentation(businessId, dto.presentation);

    try {
      await this.dataSource.transaction(async (m) => {
        await m.update(
          Screen,
          { id, businessId },
          {
            name,
            nameKey: nameKeyOf(name),
            roomId,
            show,
            showAdmissions,
            ...(moved ? { position: await this.nextPosition(m, roomId) } : {}),
            ...(presentation !== undefined ? { presentation } : {}),
          },
        );
        if (officeIds !== undefined) await this.writeOffices(m, id, officeIds);
      });
    } catch (error) {
      this.dbError(error, name);
    }
    this.changed(businessId, [id]);
    const updated = await this.publicOf(businessId, id);
    await this.record(user, ip, EVENTS.PANTALLA_ACTUALIZADA, updated.name, {
      pantallaId: id,
      cambio: keys,
      ...(dto.name !== undefined && dto.name !== screen.name
        ? { antes: screen.name }
        : {}),
    });
    return { screen: updated };
  }

  /** PIN nuevo: el aparato conectado sigue; el viejo ya no conecta (regla 12). */
  async newPin(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const screen = await this.screenOf(businessId, id);
    const pin = await this.drawFreePin(businessId);
    try {
      await this.screenRepository.update(
        { id, businessId },
        {
          pinHash: this.pinHash(businessId, pin),
          pinEncrypted: this.secrets.encrypt(pin),
        },
      );
    } catch (error) {
      this.dbError(error, screen.name);
    }
    this.changed(businessId, [id]);
    await this.record(user, ip, EVENTS.PANTALLA_PIN_CAMBIADO, screen.name, {
      pantallaId: id,
    });
    return { screen: await this.publicOf(businessId, id), pin };
  }

  /** Desvincula TODOS sus aparatos; el televisor y su PIN quedan (regla 14). */
  async unlink(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const screen = await this.screenOf(businessId, id);
    const gone = await this.dataSource.manager.delete(ScreenDevice, {
      screenId: id,
    });
    // Después de borrar: si reconecta en este instante, su token ya no vale.
    this.realtime.closeScreenChannels(id);
    this.changed(businessId, [id]);
    if (gone.affected)
      await this.record(user, ip, EVENTS.PANTALLA_DESVINCULADA, screen.name, {
        pantallaId: id,
        aparatos: gone.affected,
      });
    return { screen: await this.publicOf(businessId, id) };
  }

  // --- Los aparatos (SPEC-38) ---

  /** Nombre y/o voz de un aparato. */
  async updateDevice(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateDeviceDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    if (dto.name === undefined && dto.voice === undefined)
      throw new BadRequestException(NOTHING_TO_CHANGE_DEVICE);
    const device = await this.deviceOf(businessId, id);
    if (dto.name !== undefined) {
      const taken = await this.dataSource.manager.find(ScreenDevice, {
        where: { screenId: device.screenId, id: Not(id) },
        select: { id: true, name: true },
      });
      if (taken.some((d) => nameKeyOf(d.name) === nameKeyOf(dto.name!)))
        throw new BadRequestException(repeatedDeviceName(dto.name));
    }
    await this.dataSource.manager.update(
      ScreenDevice,
      { id },
      {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.voice !== undefined ? { voice: dto.voice } : {}),
      },
    );
    // La voz se lee al conectar: el aparato reconecta para tomarla.
    if (dto.voice !== undefined && dto.voice !== device.voice)
      this.realtime.closeDeviceChannels(id);
    this.changed(businessId, [device.screenId]);
    const screen = await this.publicOf(businessId, device.screenId);
    await this.record(user, ip, EVENTS.PANTALLA_ACTUALIZADA, screen.name, {
      pantallaId: device.screenId,
      aparatoId: id,
      cambio: [
        ...(dto.name !== undefined ? ['nombre del dispositivo'] : []),
        ...(dto.voice !== undefined ? ['voz del dispositivo'] : []),
      ],
    });
    return { device: screen.devices.find((d) => d.id === id)!, screen };
  }

  /** Desvincula un aparato; los demás siguen. */
  async removeDevice(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const device = await this.deviceOf(businessId, id);
    await this.dataSource.manager.delete(ScreenDevice, { id });
    this.realtime.closeDeviceChannels(id);
    this.changed(businessId, [device.screenId]);
    const screen = await this.screenRepository.findOneBy({
      id: device.screenId,
    });
    await this.record(
      user,
      ip,
      EVENTS.PANTALLA_DESVINCULADA,
      screen?.name ?? device.name,
      { pantallaId: device.screenId, aparatoId: id, aparato: device.name },
    );
  }

  /** SPEC-56: 403 con el plazo de pago terminado; 400 con los televisores del plan completos. */
  async ensurePlanAllowsDevice(businessId: string, m?: EntityManager) {
    await this.planLimits.assertCanCreate(businessId, 'televisores');
    await this.planLimits.assertScreenFree(businessId, m);
  }

  /** 400 si el televisor ya tiene todos sus aparatos (D4). */
  async ensureRoomForDevice(screenId: string) {
    const count = await this.dataSource.manager.countBy(ScreenDevice, {
      screenId,
    });
    if (count >= MAX_DEVICES_PER_SCREEN)
      throw new BadRequestException(TOO_MANY_DEVICES);
  }

  /**
   * Agrega un aparato al televisor (regla 10: vincular ya no reemplaza). El
   * televisor queda bloqueado mientras: dos vínculos a la vez no pasan del tope.
   */
  async addDevice(
    screen: Pick<Screen, 'id' | 'businessId'>,
    token: { id: string; tokenHash: string },
    info: {
      name?: string | null;
      agent: string | null;
      ip: string | null;
      linkedBy: string | null;
    },
  ): Promise<ScreenDevice> {
    const device = await this.dataSource.transaction(async (m) => {
      await this.planLimits.lockSite(m, screen.businessId);
      await this.ensurePlanAllowsDevice(screen.businessId, m);
      await m.findOne(Screen, {
        where: { id: screen.id },
        lock: { mode: 'pessimistic_write' },
      });
      const existing = await m.find(ScreenDevice, {
        where: { screenId: screen.id },
        select: { id: true, name: true },
      });
      if (existing.length >= MAX_DEVICES_PER_SCREEN)
        throw new BadRequestException(TOO_MANY_DEVICES);
      const names = new Set(existing.map((d) => nameKeyOf(d.name)));
      let name = info.name ? sanitizeName(info.name) : null;
      if (name && names.has(nameKeyOf(name)))
        throw new BadRequestException(repeatedDeviceName(name));
      for (let n = existing.length + 1; !name; n += 1)
        if (!names.has(nameKeyOf(`Dispositivo ${n}`)))
          name = `Dispositivo ${n}`;
      return m.save(
        m.create(ScreenDevice, {
          id: token.id,
          screenId: screen.id,
          businessId: screen.businessId,
          name,
          tokenHash: token.tokenHash,
          voice: true,
          linkedAt: new Date(),
          lastConnectionAt: null,
          appVersion: null,
          agent: info.agent,
          ip: info.ip,
          linkedBy: info.linkedBy,
        }),
      );
    });
    this.changed(screen.businessId, [screen.id]);
    return device;
  }

  private async deviceOf(businessId: string, id: string) {
    const device = await this.dataSource.manager.findOneBy(ScreenDevice, {
      id,
      businessId,
    });
    if (!device) throw new NotFoundException(DEVICE_NOT_FOUND);
    return device;
  }

  /** Borra el televisor y corta su aparato (regla 15). */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const screen = await this.screenOf(businessId, id);
    await this.screenRepository.delete({ id, businessId });
    this.realtime.closeScreenChannels(id);
    this.changed(businessId, [id]);
    await this.record(user, ip, EVENTS.PANTALLA_BORRADA, screen.name, {
      pantallaId: id,
      salaId: screen.roomId,
    });
    return { ok: true };
  }

  /** SPEC-31: `PUT /screens/:id/display`. */
  async displayOne(
    user: AuthenticatedUser,
    id: string,
    dto: DisplayDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const screen = await this.screenOf(businessId, id);
    await this.putDisplay(user, [id], dto, ip, screen.name);
    return { screen: await this.publicOf(businessId, id) };
  }

  /** SPEC-31: el diseño y/o el contenido de uno o varios televisores. */
  async putDisplay(
    user: AuthenticatedUser,
    ids: string[],
    dto: DisplayDto,
    ip: string | null,
    /** El nombre del televisor, o null si es toda una sala (regla 8). */
    screenName: string | null,
  ) {
    const businessId = requireBusiness(user);
    if (dto.layout === undefined && dto.media === undefined)
      throw new BadRequestException(NOTHING_TO_SHOW);
    let layout: ScreenLayout | null | undefined;
    if (dto.layout !== undefined) {
      layout = dto.layout ? cleanLayout(dto.layout) : null;
      const problem = layout ? layoutProblem(layout) : null;
      if (problem) throw new BadRequestException(problem);
    }
    let media: StoredMedia | null | undefined;
    if (dto.media !== undefined) {
      media = dto.media
        ? {
            videoIds: dto.media.videoIds ?? null,
            imageIds: dto.media.imageIds ?? null,
            slideSeconds: dto.media.slideSeconds,
            videoMuted: dto.media.videoMuted,
          }
        : null;
      if (media) {
        const gallery = await this.gallery(businessId);
        const problem = mediaProblem(media, {
          videos: new Set(gallery.videos.map((g) => g.id)),
          images: new Set(gallery.images.map((g) => g.id)),
        });
        if (problem) throw new BadRequestException(problem);
      }
    }
    await this.screenRepository.update(
      { id: In(ids), businessId },
      {
        ...(layout !== undefined ? { layout } : {}),
        ...(media !== undefined ? { media } : {}),
      },
    );
    this.changed(businessId, ids);
    const cambio = [
      ...(layout !== undefined ? ['diseño'] : []),
      ...(media !== undefined ? ['contenido'] : []),
    ];
    await this.record(
      user,
      ip,
      EVENTS.PANTALLA_ACTUALIZADA,
      screenName ?? `${ids.length} televisores`,
      {
        pantallaIds: ids,
        cambio,
        ...(screenName ? {} : { sala: true }),
        ...(layout !== undefined
          ? { soloPublicidad: isAdsOnly(layout ?? defaultLayout()) }
          : {}),
      },
    );
  }

  /**
   * SPEC-38: los consultorios activos que ningún televisor con aparato
   * muestra. Las ventanillas de admisión no cuentan: salen en los de su sala.
   */
  async uncovered(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const linked = await this.screenRepository
      .createQueryBuilder('s')
      .where('s.businessId = :businessId', { businessId })
      .andWhere(
        'EXISTS (SELECT 1 FROM screen_devices d WHERE d."screenId" = s.id)',
      )
      .getMany();
    // SPEC-35, regla 5: los de publicidad no muestran ningún consultorio.
    const screens = linked.filter((s) => !isAdsOnly(layoutOf(s.layout)));
    if (screens.length === 0) return { applies: false, offices: [] };
    const m = this.dataSource.manager;
    const [offices, choices, doctors] = await Promise.all([
      m.find(Office, {
        where: { businessId, isActive: true },
        relations: { service: true },
        order: { name: 'ASC' },
      }),
      this.filter.choices(businessId, screens),
      this.filter.doctorsToday(businessId),
    ]);
    // Los de Admisiones no se le ponen a un televisor: no se avisan.
    const plain = offices.filter((o) => !o.service?.isAdmissions);
    const out = uncoveredOffices(plain, choices.screens, choices.officesByRoom);
    return {
      applies: true,
      offices: out.map((o) => ({
        id: o.id,
        name: o.name,
        number: effectiveNumber(o),
        serviceName: o.service?.name ?? null,
        roomId: o.roomId,
        doctorToday: doctors.get(o.id) ?? null,
      })),
    };
  }

  async publicOf(businessId: string, id: string): Promise<PublicScreen> {
    const screen = await this.screenRepository.findOneOrFail({
      where: { id, businessId },
      relations: SCREEN_RELATIONS,
    });
    return this.toPublic(screen);
  }

  /** Avisa a esos televisores (y al panel) que vuelvan a pedir lo suyo. */
  changed(businessId: string, screenIds: string[]) {
    this.filter.invalidate(businessId);
    if (screenIds.length)
      this.realtime.publish(businessId, { type: 'screen.changed', screenIds });
  }

  // --- La vinculación (SPEC-30, regla 13) ---

  pinHash(businessId: string, pin: string) {
    return this.secrets.fingerprint(screenPinInput(businessId, pin));
  }

  /** El televisor del negocio con ese PIN, o null. */
  screenOfPin(businessId: string, hash: string) {
    return this.screenRepository.findOne({
      where: { businessId, pinHash: hash },
      relations: { room: true },
    });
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

  // --- La sesión del televisor ---

  /** El aparato del token y su televisor, o 401 `screen_unlinked`. */
  async validate(token: string | null): Promise<ScreenSession> {
    const read = readScreenToken(token);
    const device = read
      ? await this.dataSource.manager.findOne(ScreenDevice, {
          where: { id: read.id },
          relations: { screen: { business: true } },
        })
      : null;
    const screen = device?.screen;
    if (
      !read ||
      !device ||
      !screen?.business?.isActive ||
      !sameHash(device.tokenHash, hashSecret(read.secret))
    )
      throw new UnauthorizedException({
        statusCode: HttpStatus.UNAUTHORIZED,
        code: SCREEN_UNLINKED_CODE,
        message: SCREEN_UNLINKED_MESSAGE,
      });
    return {
      screenId: screen.id,
      deviceId: device.id,
      deviceName: device.name,
      voice: device.voice,
      businessId: screen.businessId,
      name: screen.name,
      lastConnectionAt: device.lastConnectionAt,
      appVersion: device.appVersion,
    };
  }

  /** Al abrir el canal. Nunca retrasa ni tumba el canal. */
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
    void this.dataSource.manager
      .update(
        ScreenDevice,
        { id: screen.deviceId },
        { lastConnectionAt: now, ...(appVersion ? { appVersion } : {}) },
      )
      .catch(() => undefined);
  }

  /** SPEC-35: si el televisor es de publicidad (para negarle la voz). */
  async isAdsOnly(screenId: string): Promise<boolean> {
    const screen = await this.screenRepository.findOne({
      where: { id: screenId },
      select: { id: true, layout: true },
    });
    return !!screen && isAdsOnly(layoutOf(screen.layout));
  }

  /** SPEC-31: lo que la foto del televisor suma sobre la cartelera. */
  async displayFor(screenId: string, session?: ScreenSession) {
    const screen = await this.screenRepository.findOneOrFail({
      where: { id: screenId },
      relations: { room: true },
    });
    const media = mediaOf(screen.media);
    const layout = layoutOf(screen.layout);
    const gallery = await this.gallery(screen.businessId);
    return {
      id: screen.id,
      name: screen.name,
      roomName: screen.room?.name ?? '',
      floor: screen.room?.floor ?? null,
      ...(session
        ? {
            device: {
              id: session.deviceId,
              name: session.deviceName,
              voice: session.voice,
            },
          }
        : {}),
      layout,
      adsOnly: isAdsOnly(layout),
      media: {
        videos: pickMedia(media.videoIds, gallery.videos),
        images: pickMedia(media.imageIds, gallery.images),
        slideSeconds: media.slideSeconds,
        videoMuted: media.videoMuted,
      },
    };
  }

  // --- Por dentro ---

  private async gallery(businessId: string) {
    const items = await this.dataSource.manager.find(BusinessMedia, {
      where: { businessId },
      order: { createdAt: 'DESC' },
    });
    const pick = (m: BusinessMedia) => ({
      id: m.id,
      url: m.url,
      posterUrl: m.posterUrl,
      width: m.width,
      height: m.height,
      duration: m.duration,
      name: m.name,
    });
    return {
      videos: items.filter((m) => m.kind === MediaKind.VIDEO).map(pick),
      images: items.filter((m) => m.kind === MediaKind.IMAGE).map(pick),
    };
  }

  async roomOf(m: EntityManager, businessId: string, roomId: string) {
    const room = await m.findOne(Room, { where: { id: roomId, businessId } });
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    return room;
  }

  private async screenOf(businessId: string, id: string) {
    const screen = await this.screenRepository.findOneBy({ id, businessId });
    if (!screen) throw new NotFoundException(SCREEN_NOT_FOUND);
    return screen;
  }

  private async nextPosition(m: EntityManager, roomId: string) {
    const row = await m
      .createQueryBuilder(Screen, 's')
      .select('COALESCE(MAX(s.position), -1)', 'max')
      .where('s.roomId = :roomId', { roomId })
      .getRawOne<{ max: number }>();
    return Number(row?.max ?? -1) + 1;
  }

  private async ensureNameFree(
    roomId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.screenRepository.existsBy({
      roomId,
      nameKey: nameKeyOf(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(repeatedScreenName(name));
  }

  /** Un PIN que no repite el de otro televisor del negocio (regla 7). */
  private async drawFreePin(businessId: string) {
    const screens = await this.screenRepository.find({
      where: { businessId },
      select: { id: true, pinHash: true },
    });
    const taken = new Set(screens.map((s) => s.pinHash));
    for (let i = 0; i < DRAW_ATTEMPTS; i += 1) {
      const pin = drawScreenPin();
      if (!taken.has(this.pinHash(businessId, pin))) return pin;
    }
    throw new BadRequestException(NO_FREE_PIN);
  }

  /** La columna Servicio del televisor (regla 9): null = la general. */
  private async validPresentation(
    businessId: string,
    requested: PresentationBodyDto | null | undefined,
  ): Promise<Presentation | null> {
    const wanted = requested ? cleanPresentation(requested) : null;
    if (!wanted) return null;
    const offices = await this.dataSource.manager.find(Office, {
      where: { businessId },
      select: { id: true },
    });
    const problem = presentationProblem(
      wanted,
      new Set(offices.map((o) => o.id)),
    );
    if (problem) throw new BadRequestException(problem);
    return wanted;
  }

  /** SPEC-38: qué muestra; con `offices`, consultorios del negocio. */
  private async validShow(
    businessId: string,
    show: ScreenShow,
    officeIds: string[] | undefined,
  ) {
    const known =
      show === ScreenShow.OFFICES && officeIds?.length
        ? await this.dataSource.manager.find(Office, {
            where: { businessId, id: In(officeIds) },
            relations: { service: true },
          })
        : [];
    // SPEC-46: las ventanillas salen con "Admisiones", no como consultorio.
    if (known.some((o) => o.service?.isAdmissions))
      throw new BadRequestException(DESK_AS_OFFICE);
    const check = checkShow(show, officeIds, new Set(known.map((o) => o.id)));
    if ('problem' in check) throw new BadRequestException(check.problem);
    return check;
  }

  /** Reemplaza los consultorios elegidos: dentro de la transacción de quien llama. */
  private async writeOffices(
    m: EntityManager,
    screenId: string,
    officeIds: string[],
  ) {
    await m.delete(ScreenOffice, { screenId });
    if (officeIds.length)
      await m.insert(
        ScreenOffice,
        officeIds.map((officeId) => ({ screenId, officeId })),
      );
  }

  private toPublic(screen: Screen): PublicScreen {
    const connected = this.realtime.connectedDevices();
    const devices = [...(screen.devices ?? [])]
      .sort((a, b) => a.linkedAt.getTime() - b.linkedAt.getTime())
      .map((d) => ({
        id: d.id,
        name: d.name,
        voice: d.voice,
        linkedAt: d.linkedAt.toISOString(),
        connected: connected.has(d.id),
        lastConnectionAt: d.lastConnectionAt?.toISOString() ?? null,
        appVersion: d.appVersion,
        agent: d.agent,
        ip: d.ip,
      }));
    return {
      id: screen.id,
      roomId: screen.roomId,
      name: screen.name,
      position: screen.position,
      pin: screen.pinEncrypted
        ? this.secrets.decrypt(screen.pinEncrypted)
        : null,
      show: screen.show,
      officeIds:
        screen.show === ScreenShow.OFFICES
          ? (screen.offices ?? []).map((o) => o.officeId)
          : [],
      showAdmissions: screen.showAdmissions,
      devices,
      connectedDevices: devices.filter((d) => d.connected).length,
      presentation: storedPresentation(screen.presentation),
      layout: layoutOf(screen.layout),
      media: mediaOf(screen.media),
      adsOnly: isAdsOnly(layoutOf(screen.layout)),
      createdAt: screen.createdAt.toISOString(),
    };
  }

  private dbError(error: unknown, name: string): never {
    const db = error as { code?: string; constraint?: string };
    if (db?.code === '23505' && db.constraint === SCREEN_NAME_UNIQUE)
      throw new BadRequestException(repeatedScreenName(name));
    if (db?.code === '23505' && db.constraint === SCREEN_PIN_UNIQUE)
      throw new BadRequestException(NO_FREE_PIN);
    if (error instanceof BadRequestException) throw error;
    if (error instanceof NotFoundException) throw error;
    handleDBErrors(error, this.logger);
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    type: SecurityEventType,
    identifier: string,
    detail: Record<string, unknown>,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type,
      success: true,
      identifier,
      detail,
    });
  }
}
