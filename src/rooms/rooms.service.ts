import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import type {
  CreateDeskDto,
  UpdateDeskDto,
} from '../admissions/dto/admission.dto';
import { DesksService, type PublicDesk } from '../admissions/desks.service';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { canAccessSection } from '../auth/interfaces/sections';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { nameKeyOf } from '../screen-filter/helpers/coverage';
import { ScreenRoom } from '../screens/entities/screen-room.entity';
import { SCREEN_NAME_UNIQUE, Screen } from '../screens/entities/screen.entity';
import { isAdsOnly, layoutOf } from '../screens/helpers/screen-display';
import { screensShowing } from '../screens/helpers/screens-of-rooms';
import {
  type PublicScreen,
  ROOM_NOT_FOUND,
  ScreensService,
} from '../screens/screens.service';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import type {
  CreateRoomDto,
  RoomOrderDto,
  UpdateRoomDto,
} from './dto/room.dto';
import { ROOM_NAME_UNIQUE, Room } from './entities/room.entity';
import { floorName } from './helpers/floor';
import { MAX_ROOMS, repeatedRoomName, sameMembers } from './helpers/room';

const NOTHING_TO_CHANGE = 'Indica qué quieres cambiar de la sala.';
const TOO_MANY_ROOMS = `Llegaste al máximo de ${MAX_ROOMS} salas.`;
const ROOMS_MISMATCH = 'La lista de salas no coincide. Recarga la página.';
const ROOM_IN_USE =
  'Esta sala tiene consultorios o ventanillas activos. Pásalos a otra sala o desactívalos primero.';
const onlyRoomOf = (screens: string[]) =>
  screens.length === 1
    ? `El televisor "${screens[0]}" solo muestra esta sala. Elígele otra sala o bórralo primero.`
    : `Estos televisores solo muestran esta sala: ${screens.join(', ')}. Elígeles otra sala o bórralos primero.`;
const nameTakenThere = (names: string[], floor: number) =>
  `En el ${floorName(floor)} ya hay un televisor llamado "${names.join('", "')}". Cámbiale el nombre antes de mover la sala.`;

/** Un consultorio como lo ve el panel dentro de su sala (SPEC-62). */
export interface PublicRoomOffice {
  id: string;
  name: string;
  number: number | null;
}

/** Una sala de espera como la ve el panel. */
export interface PublicRoom {
  id: string;
  name: string;
  floor: number;
  position: number;
  createdAt: string;
  /** Sus consultorios activos. */
  offices: PublicRoomOffice[];
  /** SPEC-36: sus ventanillas de admisión y cuántas personas esperan. */
  desks: PublicDesk[];
  admissionsWaiting: number;
  /** Los televisores que muestran sus llamados. */
  shownIn: string[];
}

export interface PublicRooms {
  rooms: PublicRoom[];
  screens: PublicScreen[];
  /** Consultorios activos sin sala: sus llamados no salen en ninguna parte. */
  withoutRoom: PublicRoomOffice[];
}

/**
 * Las SALAS DE ESPERA del negocio (SPEC-30 y 62), cada una en su piso, para el
 * panel «Salas y televisores». El negocio sale siempre del token.
 */
@Injectable()
export class RoomsService {
  private readonly logger = new Logger(RoomsService.name);

  constructor(
    @InjectRepository(Room)
    private readonly roomRepository: Repository<Room>,
    private readonly dataSource: DataSource,
    private readonly screens: ScreensService,
    private readonly securityEvents: SecurityEventsService,
    private readonly desks: DesksService,
  ) {}

  // --- Ventanillas de admisión (SPEC-36, SPEC-41) ---

  async createDesk(
    user: AuthenticatedUser,
    roomId: string,
    dto: CreateDeskDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const id = await this.desks.create(user, roomId, dto, ip);
    return { room: await this.publicRoom(businessId, id) };
  }

  async updateDesk(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateDeskDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const roomId = await this.desks.update(user, id, dto, ip);
    return { room: await this.publicRoom(businessId, roomId) };
  }

  async removeDesk(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const roomId = await this.desks.remove(user, id, ip);
    return { room: await this.publicRoom(businessId, roomId) };
  }

  /** Los televisores llevan su PIN: solo para quien tiene la sección. */
  async list(user: AuthenticatedUser): Promise<PublicRooms> {
    const all = await this.all(requireBusiness(user));
    return canAccessSection(user.role, user.sections, 'screens')
      ? all
      : { ...all, screens: [] };
  }

  async create(user: AuthenticatedUser, dto: CreateRoomDto, ip: string | null) {
    const businessId = requireBusiness(user);
    const { name, floor } = dto;
    if ((await this.roomRepository.countBy({ businessId })) >= MAX_ROOMS)
      throw new BadRequestException(TOO_MANY_ROOMS);
    await this.ensureNameFree(businessId, floor, name);
    const row = await this.roomRepository
      .createQueryBuilder('r')
      .select('COALESCE(MAX(r.position), -1)', 'max')
      .where('r.businessId = :businessId', { businessId })
      .getRawOne<{ max: number }>();
    let room: Room;
    try {
      room = await this.roomRepository.save(
        this.roomRepository.create({
          businessId,
          name,
          nameKey: nameKeyOf(name),
          floor,
          position: Number(row?.max ?? -1) + 1,
          createdBy: user.id,
        }),
      );
    } catch (error) {
      this.dbError(error, name, floor);
    }
    await this.record(user, ip, EVENTS.SALA_CREADA, room.name, {
      salaId: room.id,
      piso: floor,
    });
    return { room: await this.publicRoom(businessId, room.id) };
  }

  /** Nombre y/o piso; avisa a los televisores que la muestran (regla 5). */
  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateRoomDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    if (dto.name === undefined && dto.floor === undefined)
      throw new BadRequestException(NOTHING_TO_CHANGE);
    const room = await this.roomOf(businessId, id);
    const name = dto.name ?? room.name;
    const floor = dto.floor ?? room.floor;
    await this.ensureNameFree(businessId, floor, name, id);
    let screenIds: string[] = [];
    try {
      screenIds = await this.dataSource.transaction(async (m) => {
        await this.lock(m, businessId, id);
        const affected = await screensShowing(m, [id]);
        if (floor !== room.floor)
          await this.moveScreens(m, businessId, id, affected, floor);
        await m.update(
          Room,
          { id, businessId },
          { name, nameKey: nameKeyOf(name), floor },
        );
        return affected;
      });
    } catch (error) {
      this.dbError(error, name, floor);
    }
    this.screens.changed(businessId, screenIds);
    const cambio = [
      ...(dto.name !== undefined ? ['nombre'] : []),
      ...(dto.floor !== undefined ? ['piso'] : []),
    ];
    await this.record(user, ip, EVENTS.SALA_ACTUALIZADA, name, {
      salaId: id,
      cambio,
      ...(name !== room.name ? { antes: room.name } : {}),
      ...(floor !== room.floor ? { piso: floor, pisoAntes: room.floor } : {}),
    });
    return { room: await this.publicRoom(businessId, id) };
  }

  /** Solo vacía, y sin dejar un televisor sin nada que mostrar (regla 7). */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const room = await this.roomOf(businessId, id);
    const screenIds = await this.dataSource.transaction(async (m) => {
      await this.lock(m, businessId, id);
      if (await m.existsBy(Office, { roomId: id, isActive: true }))
        throw new BadRequestException(ROOM_IN_USE);
      const affected = await screensShowing(m, [id]);
      const alone = (await this.onlyShowing(m, affected)).filter(
        (s) => !isAdsOnly(layoutOf(s.layout)),
      );
      if (alone.length)
        throw new BadRequestException(onlyRoomOf(alone.map((s) => s.name)));
      await m.delete(Room, { id, businessId });
      return affected;
    });
    this.screens.changed(businessId, screenIds);
    await this.record(user, ip, EVENTS.SALA_BORRADA, room.name, {
      salaId: id,
      piso: room.floor,
    });
    return { ok: true };
  }

  /** Todas las salas del negocio en el orden nuevo (SPEC-30, regla 4). */
  async order(user: AuthenticatedUser, dto: RoomOrderDto, ip: string | null) {
    const businessId = requireBusiness(user);
    const rooms = await this.roomRepository.find({
      where: { businessId },
      select: { id: true },
    });
    if (
      !sameMembers(
        dto.roomIds,
        rooms.map((r) => r.id),
      )
    )
      throw new BadRequestException(ROOMS_MISMATCH);
    await this.dataSource.transaction(async (m) => {
      for (const [position, id] of dto.roomIds.entries())
        await m.update(Room, { id, businessId }, { position });
    });
    await this.record(user, ip, EVENTS.SALAS_REORDENADAS, 'salas', {
      salas: dto.roomIds.length,
    });
    return this.all(businessId);
  }

  // --- Por dentro ---

  private async all(businessId: string): Promise<PublicRooms> {
    const [rooms, offices, screens, admissions] = await Promise.all([
      this.roomRepository.find({
        where: { businessId },
        order: { floor: 'ASC', position: 'ASC', createdAt: 'ASC' },
      }),
      this.officesOf(businessId),
      this.screens.publicAll(businessId),
      this.desks.byRoom(businessId),
    ]);
    const of = (roomId: string | null) =>
      offices.filter((o) => o.roomId === roomId).map(toRoomOffice);
    return {
      rooms: rooms.map((r) => ({
        id: r.id,
        name: r.name,
        floor: r.floor,
        position: r.position,
        createdAt: r.createdAt.toISOString(),
        offices: of(r.id),
        desks: admissions.get(r.id)?.desks ?? [],
        admissionsWaiting: admissions.get(r.id)?.waiting ?? 0,
        shownIn: screens
          .filter((s) => !s.adsOnly && s.roomIds.includes(r.id))
          .map((s) => s.name),
      })),
      screens,
      withoutRoom: of(null),
    };
  }

  /** Los consultorios activos, por número. Las ventanillas las da `DesksService`. */
  private async officesOf(businessId: string): Promise<Office[]> {
    const active = await this.dataSource.manager.find(Office, {
      where: { businessId, isActive: true },
      relations: { service: true },
      order: { name: 'ASC' },
    });
    const number = (o: Office) => effectiveNumber(o) ?? Infinity;
    return active
      .filter((o) => !o.service?.isAdmissions)
      .sort((a, b) => (number(a) < number(b) ? -1 : +(number(a) > number(b))));
  }

  private async publicRoom(businessId: string, id: string) {
    const room = (await this.all(businessId)).rooms.find((r) => r.id === id);
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    return room;
  }

  private async roomOf(businessId: string, id: string) {
    const room = await this.roomRepository.findOneBy({ id, businessId });
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    return room;
  }

  /** Mientras tanto nadie la elige para un televisor. */
  private lock(m: EntityManager, businessId: string, id: string) {
    return m.findOne(Room, {
      where: { id, businessId },
      select: { id: true },
      lock: { mode: 'pessimistic_write' },
    });
  }

  /** De esos televisores, los que no muestran ninguna otra sala. */
  private async onlyShowing(m: EntityManager, screenIds: string[]) {
    if (screenIds.length === 0) return [];
    const screens = await m.find(Screen, {
      where: { id: In(screenIds) },
      relations: { rooms: true },
      order: { position: 'ASC' },
    });
    return screens.filter((s) => s.rooms?.length === 1);
  }

  /**
   * SPEC-62, regla 5: el televisor que solo muestra esta sala se va con ella;
   * los demás se quedan en su piso y dejan de mostrarla.
   */
  private async moveScreens(
    m: EntityManager,
    businessId: string,
    roomId: string,
    screenIds: string[],
    floor: number,
  ) {
    const going = await this.onlyShowing(m, screenIds);
    if (going.length) {
      const taken = await m.find(Screen, {
        where: { businessId, floor, nameKey: In(going.map((s) => s.nameKey)) },
      });
      if (taken.length)
        throw new BadRequestException(
          nameTakenThere(
            taken.map((s) => s.name),
            floor,
          ),
        );
      const position = await this.screens.nextPosition(m, businessId, floor);
      for (const [i, s] of going.entries())
        await m.update(Screen, { id: s.id }, { floor, position: position + i });
    }
    const staying = screenIds.filter((id) => !going.some((s) => s.id === id));
    if (staying.length)
      await m.delete(ScreenRoom, { roomId, screenId: In(staying) });
  }

  private async ensureNameFree(
    businessId: string,
    floor: number,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.roomRepository.existsBy({
      businessId,
      floor,
      nameKey: nameKeyOf(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(repeatedRoomName(name, floor));
  }

  private dbError(error: unknown, name: string, floor: number): never {
    const db = error as { code?: string; constraint?: string };
    if (db?.code === '23505' && db.constraint === ROOM_NAME_UNIQUE)
      throw new BadRequestException(repeatedRoomName(name, floor));
    if (db?.code === '23505' && db.constraint === SCREEN_NAME_UNIQUE)
      throw new BadRequestException(nameTakenThere(['otro igual'], floor));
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

const toRoomOffice = (office: Office): PublicRoomOffice => ({
  id: office.id,
  name: office.name,
  number: effectiveNumber(office),
});
