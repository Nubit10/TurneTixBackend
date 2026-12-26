import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, Not } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { todayIn } from '../appointments/helpers/local-time';
import { Business } from '../businesses/entities/business.entity';
import { normalizedName } from '../common/helpers/normalized-name';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { RealtimeService } from '../realtime/realtime.service';
import { Room } from '../rooms/entities/room.entity';
import { screensShowing } from '../screens/helpers/screens-of-rooms';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Service } from '../services/entities/service.entity';
import { QueueMode } from '../services/interfaces/queue-mode';
import { BusinessSettings } from '../settings/entities/business-settings.entity';
import { cleanVoice, storedVoice } from '../settings/helpers/voice';
import { Ticket } from '../tickets/entities/ticket.entity';
import { OPEN } from '../tickets/helpers/calls';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import type { CreateDeskDto, UpdateDeskDto } from './dto/admission.dto';
import {
  ADMISSIONS_PHRASE,
  ADMISSIONS_SERVICE_NAME,
  alternativeDeskName,
  clerkBusyIn,
  DESK_ACTIVITY_MS,
  DESK_BUSY_NOW,
  DESK_INACTIVE,
  DESK_NAME_TAKEN,
  DESK_NOT_FOUND,
  DESK_NUMBER_TAKEN,
  DESK_SEEN_MS,
  deskName,
  lastDeskWithPeople,
  NOT_A_CLERK,
  ROOM_NOT_FOUND,
  SERVICE_BY_APPOINTMENT,
} from './helpers/admission-rules';
import {
  functionsByDesk,
  type PublicFunction,
  setDeskFunctions,
} from './helpers/desk-functions';

/** Una ventanilla como la ve el panel de Salas (SPEC-36). */
export interface PublicDesk {
  id: string;
  name: string;
  number: number;
  isActive: boolean;
  /** Quién tiene ahora a una persona llamada en él. */
  busyBy: { userId: string; name: string } | null;
  /** SPEC-44: la admisionista que la atiende, o null. */
  assignedTo: { userId: string; name: string } | null;
  /** SPEC-63: lo que hace, y cuántas personas van hoy a ella. */
  functions: PublicFunction[];
  waiting: number;
  /** Alguien la está atendiendo ahora (llamó hace poco o la tiene abierta). */
  inUse: boolean;
}

export interface RoomAdmissions {
  desks: PublicDesk[];
  /** Personas esperando hoy en la fila de la sala. */
  waiting: number;
  /** SPEC-41, regla 7: cuántas de sus ventanillas activas están en uso. */
  desksInUse: number;
}

/**
 * LAS VENTANILLAS DE ADMISIÓN de las salas (SPEC-36; "puestos" hasta SPEC-41,
 * y en el código `desks`): consultorios del servicio
 * Admisiones con `roomId`. El primero del negocio crea (o adopta) el servicio.
 */
@Injectable()
export class DesksService {
  /** Ventanilla → quién tiene su pantalla abierta y desde cuándo la vio (en memoria). */
  private readonly seen = new Map<
    string,
    Map<string, { name: string; at: number }>
  >();

  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly realtime: RealtimeService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Esa cuenta tiene abierta la pantalla de esa ventanilla, y ya no otra. */
  noteSeen(deskId: string, user: { id: string; fullName: string }) {
    for (const [id, people] of this.seen) {
      if (id !== deskId) people.delete(user.id);
      if (people.size === 0) this.seen.delete(id);
    }
    const people =
      this.seen.get(deskId) ?? new Map<string, { name: string; at: number }>();
    people.set(user.id, { name: user.fullName, at: Date.now() });
    this.seen.set(deskId, people);
  }

  /** SPEC-47, regla 4: otra persona con esa ventanilla abierta ahora mismo. */
  openBy(deskId: string, exceptUserId: string) {
    const [other] = this.watching(deskId)
      .filter((p) => p.userId !== exceptUserId)
      .sort((a, b) => b.at - a.at);
    return other ? { userId: other.userId, name: other.name } : null;
  }

  private watching(deskId: string) {
    const since = Date.now() - DESK_SEEN_MS;
    return [...(this.seen.get(deskId) ?? [])]
      .map(([userId, p]) => ({ userId, ...p }))
      .filter((p) => p.at >= since);
  }

  /** El servicio de Admisiones del negocio, o null si aún no hay ventanillas. */
  admissionsService(businessId: string, m: EntityManager = this.manager) {
    return m.findOneBy(Service, { businessId, isAdmissions: true });
  }

  /** Para `GET /rooms`: las ventanillas y la espera de cada sala. */
  async byRoom(businessId: string): Promise<Map<string, RoomAdmissions>> {
    const service = await this.admissionsService(businessId);
    const result = new Map<string, RoomAdmissions>();
    if (!service) return result;
    const today = await this.todayOf(businessId);
    const now = Date.now();
    const [desks, open, waiting, recent, functions] = await Promise.all([
      this.manager.find(Office, {
        where: { businessId, serviceId: service.id, roomId: Not(IsNull()) },
        order: { number: 'ASC' },
      }),
      this.manager.find(Ticket, {
        where: {
          businessId,
          date: today,
          serviceId: service.id,
          status: In(OPEN),
          officeId: Not(IsNull()),
        },
        select: { id: true, officeId: true, calledBy: true },
      }),
      this.manager
        .createQueryBuilder(Ticket, 't')
        .select('t.roomId', 'roomId')
        .addSelect('t.deskId', 'deskId')
        .addSelect('COUNT(*)::int', 'count')
        .where('t.businessId = :businessId', { businessId })
        .andWhere('t.date = :today', { today })
        .andWhere('t.serviceId = :serviceId', { serviceId: service.id })
        .andWhere('t.status = :waiting', { waiting: TicketStatus.WAITING })
        .andWhere('t.roomId IS NOT NULL')
        .groupBy('t.roomId')
        .addGroupBy('t.deskId')
        .getRawMany<{ roomId: string; deskId: string | null; count: number }>(),
      this.manager
        .createQueryBuilder(Ticket, 't')
        .select('DISTINCT t.officeId', 'officeId')
        .where('t.businessId = :businessId', { businessId })
        .andWhere('t.date = :today', { today })
        .andWhere('t.serviceId = :serviceId', { serviceId: service.id })
        .andWhere('t.officeId IS NOT NULL')
        .andWhere('GREATEST(t.calledAt, t.closedAt) >= :since', {
          since: new Date(now - DESK_ACTIVITY_MS),
        })
        .getRawMany<{ officeId: string }>(),
      functionsByDesk(this.manager, businessId),
    ]);
    const active = new Set(recent.map((r) => r.officeId));
    const inUse = (id: string) =>
      busy.has(id) || active.has(id) || this.watching(id).length > 0;
    const names = await this.userNames([
      ...open.flatMap((t) => (t.calledBy ? [t.calledBy] : [])),
      ...desks.flatMap((d) => (d.assignedUserId ? [d.assignedUserId] : [])),
    ]);
    const busy = new Map(
      open.flatMap((t) =>
        t.officeId && t.calledBy
          ? [
              [
                t.officeId,
                { userId: t.calledBy, name: names.get(t.calledBy) ?? '' },
              ] as const,
            ]
          : [],
      ),
    );
    for (const d of desks) {
      const entry = result.get(d.roomId!) ?? emptyRoom();
      const used = d.isActive && inUse(d.id);
      if (used) entry.desksInUse += 1;
      entry.desks.push({
        id: d.id,
        name: d.name,
        number: effectiveNumber(d) ?? 0,
        isActive: d.isActive,
        busyBy: busy.get(d.id) ?? null,
        assignedTo: d.assignedUserId
          ? {
              userId: d.assignedUserId,
              name: names.get(d.assignedUserId) ?? '',
            }
          : null,
        functions: functions.get(d.id) ?? [],
        waiting: waiting
          .filter((w) => w.deskId === d.id)
          .reduce((sum, w) => sum + Number(w.count), 0),
        inUse: used,
      });
      result.set(d.roomId!, entry);
    }
    for (const w of waiting) {
      const entry = result.get(w.roomId) ?? emptyRoom();
      entry.waiting += Number(w.count);
      result.set(w.roomId, entry);
    }
    return result;
  }

  /** `POST /rooms/:id/desks`. */
  async create(
    user: AuthenticatedUser,
    roomId: string,
    dto: CreateDeskDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const room = await this.roomOf(businessId, roomId);
    const today = await this.todayOf(businessId);
    const rooms = new Set([room.id]);
    const desk = await this.manager.transaction(async (m) => {
      await this.lock(m, businessId);
      const name = await this.nameFor(m, businessId, dto.name, dto.number);
      const service = await this.ensureAdmissionsService(m, businessId);
      await this.ensureNumberFree(m, businessId, service.id, dto.number);
      await this.ensureNameFree(m, businessId, name);
      const created = await m.save(
        m.create(Office, {
          businessId,
          name,
          serviceId: service.id,
          roomId: room.id,
          number: dto.number,
          isActive: true,
        }),
      );
      if (dto.userId) {
        const left = await this.assign(m, created, dto.userId, today);
        if (left) rooms.add(left);
        await m.save(created);
      }
      if (dto.functionIds)
        await setDeskFunctions(m, businessId, created.id, dto.functionIds);
      return created;
    });
    await this.changed(businessId, [...rooms]);
    await this.record(user, ip, EVENTS.PUESTO_CREADO, desk.name, {
      puestoId: desk.id,
      salaId: room.id,
      numero: dto.number,
      ...(dto.userId ? { personaId: dto.userId } : {}),
      ...(dto.functionIds?.length ? { funciones: dto.functionIds.length } : {}),
    });
    return room.id;
  }

  /** `PATCH /desks/:id`. Devuelve su sala (la nueva si se movió). */
  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateDeskDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const before = await this.deskOf(businessId, id);
    const rooms = new Set([before.roomId!]);
    const today = await this.todayOf(businessId);
    const desk = await this.manager.transaction(async (m) => {
      await this.lock(m, businessId);
      const desk = await m.findOneByOrFail(Office, { id });
      if (dto.roomId !== undefined && dto.roomId !== desk.roomId) {
        if (await this.busy(m, desk.id))
          throw new ConflictException(DESK_BUSY_NOW);
        await this.ensureNotLastWithPeople(m, desk, today);
        await this.release(m, desk, today);
        desk.roomId = (await this.roomOf(businessId, dto.roomId)).id;
        rooms.add(desk.roomId);
        // SPEC-44: su persona se muda con ella.
        if (desk.assignedUserId)
          await m.update(
            User,
            { id: desk.assignedUserId },
            { roomId: desk.roomId },
          );
      }
      if (dto.number !== undefined && dto.number !== desk.number) {
        await this.ensureNumberFree(
          m,
          businessId,
          desk.serviceId!,
          dto.number,
          desk.id,
        );
        desk.number = dto.number;
      }
      if (dto.name !== undefined || dto.number !== undefined) {
        const name = await this.nameFor(
          m,
          businessId,
          dto.name ?? desk.name,
          desk.number ?? 1,
          desk.id,
        );
        if (normalizedName(name) !== normalizedName(desk.name))
          await this.ensureNameFree(m, businessId, name, desk.id);
        desk.name = name;
      }
      if (dto.isActive === false && desk.isActive) {
        if (await this.busy(m, desk.id))
          throw new ConflictException(DESK_BUSY_NOW);
        await this.ensureNotLastWithPeople(m, desk, today);
        await this.release(m, desk, today);
        desk.isActive = false;
      } else if (dto.isActive === true && !desk.isActive) {
        await this.ensureNumberFree(
          m,
          businessId,
          desk.serviceId!,
          desk.number ?? 0,
          desk.id,
        );
        desk.isActive = true;
        // Con el servicio apagado no la dejaría llamar.
        await this.ensureAdmissionsService(m, businessId);
      }
      if (dto.userId && !desk.isActive)
        throw new BadRequestException(DESK_INACTIVE);
      const person = desk.isActive ? dto.userId : null;
      if (person !== undefined) {
        const left = await this.assign(m, desk, person, today);
        if (left) rooms.add(left);
      }
      if (dto.functionIds)
        await setDeskFunctions(m, businessId, desk.id, dto.functionIds);
      delete desk.room;
      delete desk.service;
      return m.save(desk);
    });
    await this.changed(businessId, [...rooms]);
    await this.record(user, ip, EVENTS.PUESTO_ACTUALIZADO, desk.name, {
      puestoId: desk.id,
      salaId: desk.roomId,
      ...(dto.isActive !== undefined ? { activo: dto.isActive } : {}),
      ...(before.assignedUserId !== desk.assignedUserId
        ? { personaId: desk.assignedUserId }
        : {}),
      ...(dto.functionIds ? { funciones: dto.functionIds.length } : {}),
    });
    return desk.roomId!;
  }

  /** `DELETE /desks/:id` (regla 5): con historial se desactiva. */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const desk = await this.deskOf(businessId, id);
    const today = await this.todayOf(businessId);
    const deactivated = await this.manager.transaction(async (m) => {
      await this.lock(m, businessId);
      if (await this.busy(m, desk.id))
        throw new ConflictException(DESK_BUSY_NOW);
      await this.ensureNotLastWithPeople(m, desk, today);
      await this.release(m, desk, today);
      if (desk.assignedUserId)
        await m.update(User, { id: desk.assignedUserId }, { roomId: null });
      if (await m.existsBy(Ticket, { officeId: desk.id })) {
        await m.update(
          Office,
          { id: desk.id },
          { isActive: false, assignedUserId: null },
        );
        return true;
      }
      await m.delete(Office, { id: desk.id });
      return false;
    });
    await this.changed(businessId, [desk.roomId!]);
    await this.record(user, ip, EVENTS.PUESTO_BORRADO, desk.name, {
      puestoId: desk.id,
      salaId: desk.roomId,
      desactivado: deactivated,
    });
    return desk.roomId!;
  }

  /** SPEC-44: la ventanilla activa de esta cuenta, o null. */
  deskAssignedTo(businessId: string, userId: string) {
    return this.manager.findOneBy(Office, {
      businessId,
      assignedUserId: userId,
      isActive: true,
      roomId: Not(IsNull()),
    });
  }

  /**
   * SPEC-47, regla 3: la ventanilla de una admisionista desde su cuenta
   * (`null` = la elige al entrar), dentro de la transacción que la guarda.
   * Devuelve las salas que cambiaron, para avisarles con `changed`.
   */
  async assignFromAccount(
    m: EntityManager,
    businessId: string,
    userId: string,
    deskId: string | null,
  ): Promise<string[]> {
    await this.lock(m, businessId);
    const today = await this.todayOf(businessId);
    const desk = await m.findOneBy(
      Office,
      deskId
        ? {
            id: deskId,
            businessId,
            roomId: Not(IsNull()),
            service: { isAdmissions: true },
          }
        : { businessId, assignedUserId: userId, roomId: Not(IsNull()) },
    );
    if (!desk) {
      if (deskId) throw new BadRequestException(DESK_NOT_FOUND);
      return [];
    }
    if (deskId && !desk.isActive) throw new BadRequestException(DESK_INACTIVE);
    const left = await this.assign(m, desk, deskId ? userId : null, today);
    await m.save(desk);
    return [...new Set([desk.roomId!, ...(left ? [left] : [])])];
  }

  /** Una ventanilla de este negocio (de una sala y del servicio Admisiones). */
  async deskOf(businessId: string, id: string): Promise<Office> {
    const desk = await this.manager.findOne(Office, {
      where: { id, businessId, roomId: Not(IsNull()) },
      relations: { service: true },
    });
    if (!desk || !desk.service?.isAdmissions)
      throw new NotFoundException(DESK_NOT_FOUND);
    return desk;
  }

  // --- Por dentro ---

  /**
   * El servicio de Admisiones: el que ya existe; si no, el que se llame
   * "Admisiones" y sea de ventanilla (se adopta); si no, uno nuevo.
   * Su frase de voz por servicio queda
   * "admisiones, ventanilla {number}" si no tenía una.
   */
  private async ensureAdmissionsService(
    m: EntityManager,
    businessId: string,
  ): Promise<Service> {
    const current = await this.admissionsService(businessId, m);
    if (current) {
      if (current.isActive) return current;
      current.isActive = true;
      return m.save(current);
    }
    const named = await m.findOneBy(Service, {
      businessId,
      nameKey: normalizedName(ADMISSIONS_SERVICE_NAME),
    });
    let service: Service;
    if (named) {
      if (named.queueMode !== QueueMode.SHARED)
        throw new BadRequestException(SERVICE_BY_APPOINTMENT(named.name));
      named.isAdmissions = true;
      named.isActive = true;
      service = await m.save(named);
    } else {
      service = await m.save(
        m.create(Service, {
          businessId,
          name: ADMISSIONS_SERVICE_NAME,
          queueMode: QueueMode.SHARED,
          isActive: true,
          isAdmissions: true,
        }),
      );
    }
    await this.ensurePhrase(m, businessId, service.id);
    return service;
  }

  private async ensurePhrase(
    m: EntityManager,
    businessId: string,
    serviceId: string,
  ) {
    const row = await m.findOneBy(BusinessSettings, { businessId });
    if (!row) return;
    const voice = storedVoice(row.voice);
    if (voice.officePhraseByService[serviceId]) return;
    voice.officePhraseByService = {
      ...voice.officePhraseByService,
      [serviceId]: ADMISSIONS_PHRASE,
    };
    await m
      .createQueryBuilder()
      .update(BusinessSettings)
      .set({ voice: () => ':voice::jsonb', version: () => '"version" + 1' })
      .setParameters({ voice: JSON.stringify(cleanVoice(voice)) })
      .where('businessId = :businessId', { businessId })
      .execute();
  }

  private async ensureNumberFree(
    m: EntityManager,
    businessId: string,
    serviceId: string,
    number: number,
    exceptId?: string,
  ) {
    const taken = await m.existsBy(Office, {
      businessId,
      serviceId,
      roomId: Not(IsNull()),
      isActive: true,
      number,
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(DESK_NUMBER_TAKEN(number));
  }

  /**
   * El nombre escrito o el de fábrica; si "Ventanilla N" ya es de otro
   * consultorio (SPEC-28 también las llama así), "Ventanilla N Admisiones".
   */
  private async nameFor(
    m: EntityManager,
    businessId: string,
    written: string | null | undefined,
    number: number,
    exceptId?: string,
  ) {
    const name = deskName(written, number);
    if (written?.trim()) return name;
    const taken = await m.existsBy(Office, {
      businessId,
      nameKey: normalizedName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    return taken ? alternativeDeskName(number) : name;
  }

  private async ensureNameFree(
    m: EntityManager,
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await m.existsBy(Office, {
      businessId,
      nameKey: normalizedName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(DESK_NAME_TAKEN(name));
  }

  /**
   * SPEC-44, reglas 1 a 4: pone (o quita, con null) a quien atiende la
   * ventanilla, y a la cuenta en su sala. Quien llama guarda `desk`. Devuelve
   * la sala de la ventanilla que dejó, si tenía otra.
   */
  private async assign(
    m: EntityManager,
    desk: Office,
    userId: string | null,
    today: string,
  ): Promise<string | null> {
    if ((desk.assignedUserId ?? null) === userId) return null;
    const { businessId } = desk;
    const attending = (officeId: string, except: string | null) =>
      m.existsBy(Ticket, {
        businessId,
        officeId,
        date: today,
        status: In(OPEN),
        calledBy: except ? Not(except) : Not(IsNull()),
      });
    if (await attending(desk.id, userId))
      throw new ConflictException(DESK_BUSY_NOW);
    if (desk.assignedUserId)
      await m.update(User, { id: desk.assignedUserId }, { roomId: null });
    desk.assignedUserId = userId;
    if (!userId) return null;

    const person = await m.findOneBy(User, {
      id: userId,
      businessId,
      role: UserRole.ADMISSIONS,
      isActive: true,
    });
    if (!person) throw new BadRequestException(NOT_A_CLERK);
    // SPEC-47: atendiendo en otra que ella eligió, la dejaría sin cerrar.
    const elsewhere = await m.findOne(Ticket, {
      where: {
        businessId,
        date: today,
        calledBy: userId,
        officeId: Not(desk.id),
        status: In(OPEN),
        office: { service: { isAdmissions: true } },
      },
      relations: { office: true },
    });
    if (elsewhere)
      throw new ConflictException(
        clerkBusyIn(person.fullName, elsewhere.office?.name ?? 'su ventanilla'),
      );
    const previous = await m.findOneBy(Office, {
      businessId,
      assignedUserId: userId,
      id: Not(desk.id),
    });
    if (previous) {
      if (await attending(previous.id, null))
        throw new ConflictException(
          clerkBusyIn(person.fullName, previous.name),
        );
      await m.update(Office, { id: previous.id }, { assignedUserId: null });
    }
    await m.update(User, { id: userId }, { roomId: desk.roomId });
    return previous?.roomId ?? null;
  }

  /**
   * SPEC-46, regla 8: sin ventanillas activas nadie llamaría a los que ya
   * esperan en esa sala.
   */
  private async ensureNotLastWithPeople(
    m: EntityManager,
    desk: Office,
    today: string,
  ) {
    if (!desk.isActive || !desk.roomId || !desk.serviceId) return;
    const { businessId, serviceId, roomId } = desk;
    const another = await m.existsBy(Office, {
      businessId,
      serviceId,
      roomId,
      isActive: true,
      id: Not(desk.id),
    });
    if (another) return;
    const waiting = await m.countBy(Ticket, {
      businessId,
      serviceId,
      roomId,
      date: today,
      status: TicketStatus.WAITING,
    });
    if (waiting > 0) throw new ConflictException(lastDeskWithPeople(waiting));
  }

  /**
   * SPEC-63, regla 5: quienes esperaban esa ventanilla quedan en la sala, para
   * cualquiera de las otras. Con el candado de la sala: nadie se registra en
   * ella mientras tanto.
   */
  private async release(m: EntityManager, desk: Office, today: string) {
    if (!desk.roomId) return;
    await m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `admissions:room:${desk.roomId}`,
    ]);
    await m.update(
      Ticket,
      { deskId: desk.id, date: today, status: TicketStatus.WAITING },
      { deskId: null },
    );
  }

  /** Si hoy tiene a alguien llamado. */
  private async busy(m: EntityManager, officeId: string) {
    return m.existsBy(Ticket, {
      officeId,
      status: In(OPEN),
      calledAt: Not(IsNull()),
    });
  }

  private async roomOf(businessId: string, id: string) {
    const room = await this.manager.findOneBy(Room, { id, businessId });
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    return room;
  }

  private async todayOf(businessId: string) {
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    return todayIn(timeZone);
  }

  private async userNames(ids: string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const users = await this.manager.find(User, {
      where: { id: In([...new Set(ids)]) },
      select: { id: true, fullName: true },
    });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }

  private lock(m: EntityManager, businessId: string) {
    return m.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `admissions:desks:${businessId}`,
    ]);
  }

  /** Los TV que muestran esas ventanillas repintan; la cartelera, también. */
  async changed(businessId: string, roomIds: string[]) {
    const screenIds = await screensShowing(this.manager, roomIds);
    this.realtime.publish(
      businessId,
      { type: 'board.changed' },
      { type: 'admissions.changed', roomIds },
      ...(screenIds.length
        ? [{ type: 'screen.changed' as const, screenIds }]
        : []),
    );
  }

  private async record(
    user: AuthenticatedUser,
    ip: string | null,
    type: SecurityEventType,
    identifier: string,
    detail: Record<string, unknown>,
  ) {
    try {
      await this.securityEvents.record({
        ...signatureOf(user, ip),
        type,
        success: true,
        identifier,
        detail,
      });
    } catch {
      // La acción ya quedó hecha: el apunte no la tumba.
    }
  }
}

const emptyRoom = (): RoomAdmissions => ({
  desks: [],
  waiting: 0,
  desksInUse: 0,
});
