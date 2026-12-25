import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type {
  CreateDeskDto,
  UpdateDeskDto,
} from '../admissions/dto/admission.dto';
import {
  DesksService,
  type PublicDesk,
  type RoomAdmissions,
} from '../admissions/desks.service';
import { ROOM_HAS_DESKS } from '../admissions/helpers/admission-rules';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { nameKeyOf } from '../screen-filter/helpers/coverage';
import type { CreateScreenDto, DisplayDto } from '../screens/dto/screen.dto';
import { Screen } from '../screens/entities/screen.entity';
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
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { screensOfRooms } from '../screens/helpers/room-screens';
import type {
  CreateRoomDto,
  RoomOfficesDto,
  RoomOrderDto,
  ScreenOrderDto,
  UpdateRoomDto,
} from './dto/room.dto';
import { ROOM_NAME_UNIQUE, Room } from './entities/room.entity';
import { fillFirstRoom } from './helpers/only-room';
import { MAX_ROOMS, repeatedRoomName, sameMembers } from './helpers/room';

const NOTHING_TO_CHANGE = 'Indica qué quieres cambiar de la sala.';
const HAS_SCREENS =
  'Esta sala tiene televisores. Bórralos o muévelos a otra sala primero.';
const TOO_MANY_ROOMS = `Llegaste al máximo de ${MAX_ROOMS} salas.`;
const ROOMS_MISMATCH = 'La lista de salas no coincide. Recarga la página.';
const SCREENS_MISMATCH =
  'La lista de televisores no coincide. Recarga la página.';
const EMPTY_ROOM = 'Esta sala no tiene televisores.';
const OFFICE_UNKNOWN = 'Uno de los consultorios no existe. Recarga la página.';
const DESK_HERE =
  'Uno de los elegidos es una ventanilla: esas se manejan en Ventanillas.';

/** Un consultorio de la sala (SPEC-38). */
export interface RoomOffice {
  id: string;
  name: string;
  number: number | null;
  serviceId: string | null;
  serviceName: string | null;
  isActive: boolean;
}

/** Una sala como la ve el panel (SPEC-30 `Room`). */
export interface PublicRoom {
  id: string;
  name: string;
  floor: string | null;
  position: number;
  createdAt: string;
  screens: PublicScreen[];
  /** SPEC-38: los consultorios de la sala (sin las ventanillas de admisión). */
  offices: RoomOffice[];
  /** SPEC-36: sus ventanillas de admisión y cuántas personas esperan. */
  desks: PublicDesk[];
  admissionsWaiting: number;
}

/**
 * Las SALAS del negocio y sus televisores (SPEC-30), para el panel
 * "Televisores". El negocio sale siempre del token.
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

  // --- Consultorios de la sala (SPEC-38) ---

  /**
   * Deja en la sala exactamente esos consultorios. Uno de otra sala se mueve
   * aquí (D3: una sola sala); los que estaban y no vienen quedan sin sala.
   */
  async setOffices(
    user: AuthenticatedUser,
    roomId: string,
    dto: RoomOfficesDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const room = await this.roomOf(businessId, roomId);
    const wanted = [...new Set(dto.officeIds)];
    const m = this.dataSource.manager;
    const [chosen, current] = await Promise.all([
      wanted.length
        ? m.find(Office, {
            where: { businessId, id: In(wanted) },
            relations: { service: true },
          })
        : ([] as Office[]),
      m.find(Office, {
        where: { businessId, roomId },
        relations: { service: true },
      }),
    ]);
    if (chosen.length !== wanted.length)
      throw new BadRequestException(OFFICE_UNKNOWN);
    if (chosen.some((o) => o.service?.isAdmissions))
      throw new BadRequestException(DESK_HERE);
    const leaving = current.filter(
      (o) => !o.service?.isAdmissions && !wanted.includes(o.id),
    );
    const arriving = chosen.filter((o) => o.roomId !== roomId);
    await this.dataSource.transaction(async (t) => {
      if (leaving.length)
        await t.update(
          Office,
          { id: In(leaving.map((o) => o.id)) },
          { roomId: null },
        );
      if (arriving.length)
        await t.update(
          Office,
          { id: In(arriving.map((o) => o.id)) },
          { roomId },
        );
    });
    if (leaving.length || arriving.length) {
      const screenIds = await screensOfRooms(m, businessId, [
        roomId,
        ...arriving.map((o) => o.roomId),
      ]);
      this.screens.changed(businessId, screenIds);
      await this.record(user, ip, EVENTS.SALA_ACTUALIZADA, room.name, {
        salaId: roomId,
        cambio: ['consultorios'],
        entran: arriving.map((o) => o.name),
        salen: leaving.map((o) => o.name),
      });
    }
    return { room: await this.publicRoom(businessId, roomId) };
  }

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

  async list(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    return { rooms: await this.publicRooms(businessId) };
  }

  async create(user: AuthenticatedUser, dto: CreateRoomDto, ip: string | null) {
    const businessId = requireBusiness(user);
    if ((await this.roomRepository.countBy({ businessId })) >= MAX_ROOMS)
      throw new BadRequestException(TOO_MANY_ROOMS);
    await this.ensureNameFree(businessId, dto.name);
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
          name: dto.name,
          nameKey: nameKeyOf(dto.name),
          floor: dto.floor ?? null,
          position: Number(row?.max ?? -1) + 1,
          createdBy: user.id,
        }),
      );
    } catch (error) {
      this.dbError(error, dto.name);
    }
    await fillFirstRoom(this.roomRepository.manager, businessId, room.id);
    await this.record(user, ip, EVENTS.SALA_CREADA, room.name, {
      salaId: room.id,
    });
    return { room: await this.publicRoom(businessId, room.id) };
  }

  /** Nombre y/o piso; avisa a sus televisores (regla 16). */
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
    if (dto.name !== undefined)
      await this.ensureNameFree(businessId, dto.name, id);
    try {
      await this.roomRepository.update(
        { id, businessId },
        {
          ...(dto.name !== undefined
            ? { name: dto.name, nameKey: nameKeyOf(dto.name) }
            : {}),
          ...(dto.floor !== undefined ? { floor: dto.floor } : {}),
        },
      );
    } catch (error) {
      this.dbError(error, dto.name ?? room.name);
    }
    this.screens.changed(businessId, await this.screenIdsOf(id));
    const cambio = [
      ...(dto.name !== undefined ? ['nombre'] : []),
      ...(dto.floor !== undefined ? ['piso'] : []),
    ];
    await this.record(
      user,
      ip,
      EVENTS.SALA_ACTUALIZADA,
      dto.name ?? room.name,
      {
        salaId: id,
        cambio,
        ...(dto.name !== undefined && dto.name !== room.name
          ? { antes: room.name }
          : {}),
      },
    );
    return { room: await this.publicRoom(businessId, id) };
  }

  /** Solo sin televisores (regla 5). */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const room = await this.roomOf(businessId, id);
    await this.dataSource.transaction(async (m) => {
      await m.findOne(Room, {
        where: { id, businessId },
        select: { id: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (await m.existsBy(Screen, { roomId: id }))
        throw new BadRequestException(HAS_SCREENS);
      if (await this.desks.hasActiveDesks(id, m))
        throw new BadRequestException(ROOM_HAS_DESKS);
      await m.delete(Room, { id, businessId });
    });
    await this.record(user, ip, EVENTS.SALA_BORRADA, room.name, {
      salaId: id,
    });
    return { ok: true };
  }

  /** Todas las salas del negocio en el orden nuevo (regla 4). */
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
    return { rooms: await this.publicRooms(businessId) };
  }

  /** Crea un televisor en la sala, con su PIN. */
  async createScreen(
    user: AuthenticatedUser,
    roomId: string,
    dto: CreateScreenDto,
    ip: string | null,
  ) {
    return this.screens.create(user, roomId, dto, ip);
  }

  /** Todos los televisores de la sala en el orden nuevo (regla 11). */
  async orderScreens(
    user: AuthenticatedUser,
    roomId: string,
    dto: ScreenOrderDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const room = await this.roomOf(businessId, roomId);
    const ids = await this.screenIdsOf(roomId);
    if (!sameMembers(dto.screenIds, ids))
      throw new BadRequestException(SCREENS_MISMATCH);
    await this.dataSource.transaction(async (m) => {
      for (const [position, id] of dto.screenIds.entries())
        await m.update(Screen, { id, businessId, roomId }, { position });
    });
    await this.record(user, ip, EVENTS.SALA_ACTUALIZADA, room.name, {
      salaId: roomId,
      cambio: ['orden de televisores'],
    });
    return { room: await this.publicRoom(businessId, roomId) };
  }

  /** SPEC-31, regla 8: el mismo diseño y/o contenido a toda la sala. */
  async display(
    user: AuthenticatedUser,
    roomId: string,
    dto: DisplayDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    await this.roomOf(businessId, roomId);
    const ids = await this.screenIdsOf(roomId);
    if (ids.length === 0) throw new BadRequestException(EMPTY_ROOM);
    await this.screens.putDisplay(user, ids, dto, ip, null);
    return { room: await this.publicRoom(businessId, roomId) };
  }

  // --- Por dentro ---

  private async publicRooms(businessId: string): Promise<PublicRoom[]> {
    const [rooms, screens, admissions, offices] = await Promise.all([
      this.roomRepository.find({
        where: { businessId },
        order: { position: 'ASC', createdAt: 'ASC' },
      }),
      this.screens.publicByRoom(businessId),
      this.desks.byRoom(businessId),
      this.officesByRoom(businessId),
    ]);
    return rooms.map((r) =>
      toPublicRoom(
        r,
        screens.get(r.id) ?? [],
        offices.get(r.id) ?? [],
        admissions.get(r.id),
      ),
    );
  }

  private async publicRoom(businessId: string, id: string) {
    const [room, screens, admissions, offices] = await Promise.all([
      this.roomRepository.findOneByOrFail({ id, businessId }),
      this.screens.publicByRoom(businessId),
      this.desks.byRoom(businessId),
      this.officesByRoom(businessId),
    ]);
    return toPublicRoom(
      room,
      screens.get(id) ?? [],
      offices.get(id) ?? [],
      admissions.get(id),
    );
  }

  /** Sala → sus consultorios (sin las ventanillas de admisión), por nombre. */
  private async officesByRoom(businessId: string) {
    const rows = await this.dataSource.manager.find(Office, {
      where: { businessId, roomId: Not(IsNull()) },
      relations: { service: true },
      order: { name: 'ASC' },
    });
    const out = new Map<string, RoomOffice[]>();
    for (const o of rows) {
      if (o.service?.isAdmissions) continue;
      out.set(o.roomId!, [
        ...(out.get(o.roomId!) ?? []),
        {
          id: o.id,
          name: o.name,
          number: effectiveNumber(o),
          serviceId: o.serviceId,
          serviceName: o.service?.name ?? null,
          isActive: o.isActive,
        },
      ]);
    }
    return out;
  }

  private async roomOf(businessId: string, id: string) {
    const room = await this.roomRepository.findOneBy({ id, businessId });
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    return room;
  }

  private async screenIdsOf(roomId: string) {
    const rows = await this.dataSource.manager.find(Screen, {
      where: { roomId },
      select: { id: true },
    });
    return rows.map((s) => s.id);
  }

  private async ensureNameFree(
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.roomRepository.existsBy({
      businessId,
      nameKey: nameKeyOf(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(repeatedRoomName(name));
  }

  private dbError(error: unknown, name: string): never {
    const db = error as { code?: string; constraint?: string };
    if (db?.code === '23505' && db.constraint === ROOM_NAME_UNIQUE)
      throw new BadRequestException(repeatedRoomName(name));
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

function toPublicRoom(
  room: Room,
  screens: PublicScreen[],
  offices: RoomOffice[],
  admissions?: RoomAdmissions,
): PublicRoom {
  return {
    id: room.id,
    name: room.name,
    floor: room.floor,
    position: room.position,
    createdAt: room.createdAt.toISOString(),
    screens,
    offices,
    desks: admissions?.desks ?? [],
    admissionsWaiting: admissions?.waiting ?? 0,
  };
}
