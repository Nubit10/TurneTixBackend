import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Not, Repository } from 'typeorm';
import { UserAdmissionRoom } from '../auth/entities/user-admission-room.entity';
import { UserReferralOffice } from '../auth/entities/user-referral-office.entity';
import { User } from '../auth/entities/user.entity';
import { UserSite } from '../auth/entities/user-site.entity';
import { OwnPasswordBrake } from '../auth/helpers/own-password-brake';
import { comparePassword, hashPassword } from '../auth/helpers/passwords';
import { toPublicUser } from '../auth/helpers/public-user';
import {
  adminsFromElsewhere,
  sitesByUser,
  sitesWithoutAdmin,
} from '../auth/helpers/site-reach';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { sectionsOfRole } from '../auth/interfaces/sections';
import {
  BUSINESS_ROLES,
  ROLE_INFO,
  ROOM_ROLES,
  UserRole,
} from '../auth/interfaces/user-role';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { QueueMode } from '../services/interfaces/queue-mode';
import { Room } from '../rooms/entities/room.entity';
import { DesksService } from '../admissions/desks.service';
import { PlanLimitsService } from '../plan-limits/plan-limits.service';
import { clerkBusyIn } from '../admissions/helpers/admission-rules';
import { Ticket } from '../tickets/entities/ticket.entity';
import { OPEN } from '../tickets/helpers/calls';
import { todayOf } from '../tickets/helpers/out-of-use';
import { PaginationDto } from '../common/dtos/pagination.dto';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { SecurityEventSignature } from '../security/interfaces/security-events';
import { RateLimiter } from '../security/helpers/rate-limiter';
import { SecurityEventsService } from '../security/security-events.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  creationNote,
  editNotes,
  rejectedCreationNote,
  rejectedEditNote,
  rejectedRenameNote,
} from './helpers/account-audit';
import {
  Actor,
  checkCreate,
  checkKeepsAnAdmin,
  checkReach,
  checkUpdate,
  Rejection,
  RequestedChange,
} from './helpers/permission-policy';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly securityEvents: SecurityEventsService,
    private readonly desks: DesksService,
    private readonly planLimits: PlanLimitsService,
    rateLimiter: RateLimiter,
  ) {
    this.ownPassword = new OwnPasswordBrake(rateLimiter);
  }

  private readonly ownPassword: OwnPasswordBrake;

  async findAll(
    actor: AuthenticatedUser,
    { limit = 50, offset = 0 }: PaginationDto,
  ) {
    const businessId = this.requireBusiness(actor);
    const visitors = await adminsFromElsewhere(
      this.userRepository.manager,
      businessId,
    );
    const users = await this.userRepository.find({
      where: [
        // El dueño no es personal de la sede: ni se ve ni se cambia desde aquí.
        { businessId, role: Not(UserRole.OWNER) },
        // SPEC-65: también quien la administra desde otra, para saber quién entra.
        ...(visitors.length ? [{ id: In(visitors) }] : []),
      ],
      relations: { room: true },
      order: { fullName: 'ASC' },
      take: limit,
      skip: offset,
    });
    return this.withPlaces(users, actor);
  }

  async findOne(actor: AuthenticatedUser, id: string) {
    const user = await this.findInBusiness(this.requireBusiness(actor), id);
    return (await this.withPlaces([user], actor))[0];
  }

  /** Las cuentas con sus consultorios (SPEC-41), sus admisiones y su ventanilla (SPEC-47). */
  private async withPlaces(users: User[], actor: AuthenticatedUser) {
    const ids = users.map((u) => u.id);
    const [offices, rooms, desks, sites] = await Promise.all([
      this.referralOfficesOf(ids),
      this.admissionRoomsOf(ids),
      this.desksOf(ids),
      sitesByUser(this.userRepository.manager, [...ids, actor.id]),
    ]);
    const reachOf = (u: User) => ({
      id: u.id,
      organizationId: u.organizationId,
      siteIds: (sites.get(u.id) ?? []).map((s) => s.id),
    });
    return users.map((u) => ({
      ...toPublicUser(u),
      // SPEC-65: su cuenta es de otra sede y también administra ésta.
      isFromAnotherSite: u.businessId !== actor.businessId,
      managesSites: (sites.get(u.id)?.length ?? 0) > 1,
      canEdit: checkReach(reachOf(actor), reachOf(u)) === null,
      referralOffices: (offices.get(u.id) ?? []).map(toReferralOffice),
      // Un portero de antes de SPEC-47, con sala fija, solo manda a esa.
      admissionRooms:
        u.role === UserRole.PORTER
          ? (rooms.get(u.id) ?? (u.room ? [u.room] : [])).map((r) => ({
              id: r.id,
              name: r.name,
              floor: r.floor,
            }))
          : [],
      desk: desks.get(u.id) ?? null,
    }));
  }

  async create(
    actor: AuthenticatedUser,
    dto: CreateUserDto,
    ip: string | null,
  ) {
    const businessId = this.requireBusiness(actor);
    await this.planLimits.assertCanCreate(businessId, 'usuarios');
    const sections =
      dto.role === UserRole.ADMIN ? null : (dto.sections ?? null);
    const clerkDesk = dto.role === UserRole.ADMISSIONS ? dto.deskId : undefined;
    const admissionRoomIds = await this.admissionRoomsFor(
      businessId,
      dto.role,
      dto.admissionRoomIds,
    );
    // Con lista (portero) o ventanilla (admisionista), la sala fija no va.
    const roomId =
      clerkDesk || admissionRoomIds
        ? null
        : await this.roomFor(businessId, dto.role, dto.roomId);
    const referralOfficeIds = await this.referralsFor(
      businessId,
      dto.role,
      dto.referralOfficeIds,
    );

    const signature = this.signature(actor, ip);
    const rejection = checkCreate(this.toActor(actor), {
      role: dto.role,
      sections,
    });
    if (rejection) {
      await this.securityEvents.recordMany(
        [rejectedCreationNote(dto.username, dto.role, rejection.reason)],
        signature,
      );
      this.throwIfRejected(rejection);
    }
    await this.ensureUsernameFree(dto.username);

    let changedRooms: string[] = [];
    try {
      const user = this.userRepository.create({
        businessId,
        fullName: dto.fullName,
        username: dto.username,
        role: dto.role,
        area: dto.area ?? null,
        // El portero no guarda lista: lo suyo sale de PORTER_SECTIONS.
        sections: dto.role === UserRole.PORTER ? null : sections,
        roomId,
        password: await hashPassword(dto.password),
      });
      await this.userRepository.manager.transaction(async (m) => {
        await m.save(user);
        await this.writeReferrals(m, user.id, referralOfficeIds);
        await this.writeAdmissionRooms(m, user.id, admissionRoomIds ?? []);
        if (clerkDesk)
          changedRooms = await this.desks.assignFromAccount(
            m,
            businessId,
            user.id,
            clerkDesk,
          );
      });
      if (changedRooms.length)
        await this.desks.changed(businessId, changedRooms);
      await this.securityEvents.recordMany(
        [
          creationNote({
            ...user,
            referralOfficeIds,
            admissionRoomIds: admissionRoomIds ?? [],
            deskId: clerkDesk ?? null,
          }),
        ],
        signature,
      );
      return this.findOne(actor, user.id);
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateUserDto,
    ip: string | null,
  ) {
    const businessId = this.requireBusiness(actor);
    const target = await this.findInBusiness(businessId, id);

    const resultingRole = dto.role ?? target.role;
    // Para un ADMIN las secciones no aplican: se guardan como null.
    const sections =
      resultingRole === UserRole.ADMIN
        ? dto.role === UserRole.ADMIN
          ? null
          : undefined
        : dto.sections;
    const change = {
      role: dto.role,
      sections,
      password: dto.password,
      isActive: dto.isActive,
      currentPassword: await this.checkOwnPassword(actor, target.id, dto),
    };

    const signature = this.signature(actor, ip);
    const manager = this.userRepository.manager;
    const sites = await sitesByUser(manager, [actor.id, target.id]);
    const siteIdsOf = (userId: string) =>
      (sites.get(userId) ?? []).map((s) => s.id);
    const onlyTheirs = await sitesWithoutAdmin(
      manager,
      siteIdsOf(target.id),
      target.id,
    );
    const rejection =
      checkReach(
        { ...pickReach(actor), siteIds: siteIdsOf(actor.id) },
        { ...pickReach(target), siteIds: siteIdsOf(target.id) },
      ) ??
      this.checkRoleFromAnotherSite(actor, target, dto) ??
      checkUpdate(this.toActor(actor), target, change) ??
      checkKeepsAnAdmin(
        target,
        change,
        onlyTheirs.map((s) => s.name),
      );
    if (rejection) {
      await this.securityEvents.recordMany(
        [rejectedEditNote(target, rejection.reason)],
        signature,
      );
      this.throwIfRejected(rejection);
    }

    if (
      dto.username !== undefined &&
      dto.username.trim().toLowerCase() !== target.username
    ) {
      try {
        await this.ensureUsernameFree(dto.username, target.id);
      } catch (error) {
        if (error instanceof BadRequestException) {
          await this.securityEvents.recordMany(
            [rejectedRenameNote(target, dto.username, error.message)],
            signature,
          );
        }
        throw error;
      }
    }

    // SPEC-41: con otro rol se quedan vacíos; sin mandarlos, los que tenía.
    const hadReferrals = (
      (await this.referralOfficesOf([target.id])).get(target.id) ?? []
    ).map((o) => o.id);
    const referralOfficeIds =
      resultingRole === UserRole.ADMISSIONS && !dto.referralOfficeIds
        ? hadReferrals
        : await this.referralsFor(
            businessId,
            resultingRole,
            dto.referralOfficeIds,
          );

    // SPEC-47: las admisiones del portero y la ventanilla de la admisionista.
    const hadRooms = (
      (await this.admissionRoomsOf([target.id])).get(target.id) ?? []
    ).map((r) => r.id);
    const givenRooms = await this.admissionRoomsFor(
      businessId,
      resultingRole,
      dto.admissionRoomIds,
    );
    const admissionRoomIds =
      resultingRole !== UserRole.PORTER
        ? []
        : (givenRooms ?? (dto.roomId === undefined ? hadRooms : []));
    const hadDesk = (await this.desksOf([target.id])).get(target.id)?.id;
    const isClerk = resultingRole === UserRole.ADMISSIONS;
    const staysActive = dto.isActive ?? target.isActive;
    if (isClerk && dto.deskId && !staysActive)
      throw new BadRequestException(
        'Activa la cuenta antes de darle una ventanilla.',
      );
    const clerkDesk = isClerk && staysActive ? dto.deskId : undefined;

    const before = {
      ...target,
      referralOfficeIds: hadReferrals,
      admissionRoomIds: hadRooms,
      deskId: hadDesk ?? null,
    };
    const passwordChanged = dto.password !== undefined;

    if (dto.fullName !== undefined) target.fullName = dto.fullName;
    if (dto.username !== undefined) target.username = dto.username;
    if (dto.area !== undefined) target.area = dto.area;
    if (dto.role !== undefined) target.role = dto.role;
    // SPEC-65: solo un administrador lleva varias sedes.
    const losesSites = target.role !== UserRole.ADMIN;
    if (losesSites) target.organizationId = null;
    if (sections !== undefined) target.sections = sections;
    if (target.role === UserRole.PORTER) target.sections = null;
    // SPEC-36: la sala, solo de admisionista y portero; al administrador se le quita.
    // SPEC-47: con lista de admisiones no lleva sala; con ventanilla, la de ella.
    if (target.role === UserRole.ADMIN || givenRooms) target.roomId = null;
    else if (dto.roomId !== undefined && !clerkDesk)
      target.roomId = await this.roomFor(businessId, target.role, dto.roomId);
    delete target.room;
    if (dto.isActive !== undefined) target.isActive = dto.isActive;
    await this.ensureNotAttending(before, target);
    if (dto.password !== undefined) {
      target.password = await hashPassword(dto.password);
      // Las sesiones abiertas de esa cuenta dejan de valer.
      target.credentialsVersion++;
    }

    let changedRooms: string[] = [];
    try {
      await this.userRepository.manager.transaction(async (m) => {
        await m.save(target);
        if (losesSites) await m.delete(UserSite, { userId: target.id });
        await this.writeReferrals(m, target.id, referralOfficeIds);
        await this.writeAdmissionRooms(m, target.id, admissionRoomIds);
        if (clerkDesk !== undefined) {
          changedRooms = await this.desks.assignFromAccount(
            m,
            businessId,
            target.id,
            clerkDesk,
          );
          // Soltarla quita la sala: queda la que se eligió, si se eligió una.
          if (!clerkDesk && dto.roomId !== undefined)
            await m.update(
              User,
              { id: target.id },
              { roomId: target.roomId ?? null },
            );
        }
        if (!clerkDesk) await this.releaseDesk(m, target);
      });
      if (changedRooms.length)
        await this.desks.changed(businessId, changedRooms);
      const saved = await this.findOne(actor, target.id);
      await this.securityEvents.recordMany(
        editNotes(
          before,
          {
            ...target,
            roomId: saved.roomId,
            referralOfficeIds,
            admissionRoomIds,
            deskId: saved.desk?.id ?? null,
          },
          passwordChanged,
        ),
        signature,
      );
      return saved;
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  /** SPEC-36: los roles de un negocio, para pintar las tarjetas de rol. */
  roles() {
    return BUSINESS_ROLES.map((role) => ({
      role,
      ...ROLE_INFO[role],
      usesRoom: ROOM_ROLES.includes(role),
      // SPEC-41: a este rol se le asignan consultorios (`referralOfficeIds`).
      usesReferralOffices: role === UserRole.ADMISSIONS,
      defaultSections:
        role === UserRole.ADMIN
          ? []
          : sectionsOfRole(role)
              .filter((s) => !s.adminOnly && !s.isAction)
              .map((s) => s.key),
    }));
  }

  /** SPEC-54: si quien cambia SU contraseña escribió bien la actual. */
  private async checkOwnPassword(
    actor: AuthenticatedUser,
    targetId: string,
    dto: UpdateUserDto,
  ): Promise<RequestedChange['currentPassword']> {
    if (actor.id !== targetId || dto.password === undefined) return undefined;
    if (!dto.currentPassword) return 'missing';
    this.ownPassword.check(actor.id);
    const account = await this.userRepository.findOne({
      where: { id: targetId },
      select: { id: true, password: true },
    });
    const ok =
      !!account?.password &&
      (await comparePassword(dto.currentPassword, account.password));
    if (ok) this.ownPassword.succeeded(actor.id);
    else this.ownPassword.failed(actor.id);
    return ok ? 'ok' : 'wrong';
  }

  /** Usuario → sus consultorios (SPEC-41), por nombre. */
  private async referralOfficesOf(userIds: string[]) {
    const out = new Map<string, Office[]>();
    if (userIds.length === 0) return out;
    const rows = await this.userRepository.manager.find(UserReferralOffice, {
      where: { userId: In(userIds) },
      relations: { office: true },
      order: { office: { name: 'ASC' } },
    });
    for (const r of rows)
      out.set(r.userId, [...(out.get(r.userId) ?? []), r.office!]);
    return out;
  }

  /**
   * SPEC-41: los consultorios a los que envía una admisionista: de ESTE
   * negocio y donde atienda un médico. Con otro rol, ninguno.
   */
  private async referralsFor(
    businessId: string,
    role: UserRole,
    officeIds: string[] | null | undefined,
  ): Promise<string[]> {
    if (role !== UserRole.ADMISSIONS || !officeIds?.length) return [];
    const offices = await this.userRepository.manager.find(Office, {
      where: { businessId, id: In(officeIds) },
      relations: { service: true },
    });
    if (offices.length !== new Set(officeIds).size)
      throw new BadRequestException(
        'Uno de los consultorios elegidos no existe. Recarga la página.',
      );
    const wrong = offices.find(
      (o) => o.service?.queueMode === QueueMode.SHARED,
    );
    if (wrong)
      throw new BadRequestException(
        `${wrong.name} es una ventanilla: solo se puede enviar a consultorios donde atiende un médico.`,
      );
    return offices.map((o) => o.id);
  }

  /** Portero → las admisiones a las que puede mandar (SPEC-47), en orden. */
  private async admissionRoomsOf(userIds: string[]) {
    const out = new Map<string, Room[]>();
    if (userIds.length === 0) return out;
    const rows = await this.userRepository.manager.find(UserAdmissionRoom, {
      where: { userId: In(userIds) },
      relations: { room: true },
      order: { room: { position: 'ASC', createdAt: 'ASC' } },
    });
    for (const r of rows)
      out.set(r.userId, [...(out.get(r.userId) ?? []), r.room!]);
    return out;
  }

  /** Admisionista → la ventanilla activa que tiene asignada (SPEC-44). */
  private async desksOf(userIds: string[]) {
    if (userIds.length === 0) return new Map<string, DeskOfUser>();
    const desks = await this.userRepository.manager.find(Office, {
      where: { assignedUserId: In(userIds), isActive: true },
    });
    return new Map(
      desks.map((d) => [
        d.assignedUserId!,
        { id: d.id, name: d.name, number: d.number ?? null },
      ]),
    );
  }

  /** SPEC-47, regla 1: salas de ESTE negocio; sin mandarla o con otro rol, null. */
  private async admissionRoomsFor(
    businessId: string,
    role: UserRole,
    roomIds: string[] | null | undefined,
  ): Promise<string[] | null> {
    if (role !== UserRole.PORTER || !roomIds) return null;
    if (roomIds.length === 0) return [];
    const found = await this.userRepository.manager.countBy(Room, {
      businessId,
      id: In(roomIds),
    });
    if (found !== roomIds.length)
      throw new BadRequestException(
        'Una de las salas elegidas no existe. Recarga la página.',
      );
    return roomIds;
  }

  private async writeAdmissionRooms(
    m: EntityManager,
    userId: string,
    roomIds: string[],
  ) {
    await m.delete(UserAdmissionRoom, { userId });
    if (roomIds.length)
      await m.insert(
        UserAdmissionRoom,
        roomIds.map((roomId) => ({ userId, roomId })),
      );
  }

  /** Los reemplaza, dentro de la transacción de quien guarda la cuenta. */
  private async writeReferrals(
    m: EntityManager,
    userId: string,
    officeIds: string[],
  ) {
    await m.delete(UserReferralOffice, { userId });
    if (officeIds.length)
      await m.insert(
        UserReferralOffice,
        officeIds.map((officeId) => ({ userId, officeId })),
      );
  }

  /**
   * SPEC-44, regla 6: apagada, con otro rol o en otra sala, ya no atiende la
   * ventanilla que tenía asignada.
   */
  private async releaseDesk(m: EntityManager, user: User) {
    const keeps = user.role === UserRole.ADMISSIONS && user.isActive;
    await m.update(
      Office,
      {
        assignedUserId: user.id,
        ...(keeps && user.roomId ? { roomId: Not(user.roomId) } : {}),
      },
      { assignedUserId: null },
    );
  }

  /**
   * SPEC-46, regla 9: con una persona llamada no se le quita la ventanilla,
   * igual que en Admisiones.
   */
  private async ensureNotAttending(
    before: Pick<User, 'id' | 'businessId' | 'fullName' | 'role' | 'roomId'>,
    after: User,
  ) {
    if (before.role !== UserRole.ADMISSIONS || !before.businessId) return;
    const stops = !after.isActive || after.role !== UserRole.ADMISSIONS;
    if (!stops && after.roomId === before.roomId) return;
    const m = this.userRepository.manager;
    const ticket = await m.findOne(Ticket, {
      where: {
        businessId: before.businessId,
        date: await todayOf(m, before.businessId),
        calledBy: before.id,
        status: In([...OPEN]),
      },
      relations: { office: true },
    });
    if (!ticket || (!stops && after.roomId === ticket.roomId)) return;
    throw new ConflictException(
      clerkBusyIn(before.fullName, ticket.office?.name ?? 'su ventanilla'),
    );
  }

  /** SPEC-36: la sala de una admisionista o portero, de ESTE negocio; otro rol, null. */
  private async roomFor(
    businessId: string,
    role: UserRole,
    roomId: string | null | undefined,
  ): Promise<string | null> {
    if (!ROOM_ROLES.includes(role) || !roomId) return null;
    const exists = await this.userRepository.manager.existsBy(Room, {
      id: roomId,
      businessId,
    });
    if (!exists) throw new BadRequestException('La sala elegida no existe.');
    return roomId;
  }

  /**
   * Un id de otro negocio responde 404, no 403: no se delata que existe. El
   * administrador que lleva esta sede desde otra sí es de aquí (SPEC-65).
   */
  private async findInBusiness(businessId: string, id: string) {
    const user = await this.userRepository.findOne({
      where: { id },
      relations: { room: true },
    });
    if (
      user &&
      user.role !== UserRole.OWNER &&
      (user.businessId === businessId ||
        (
          await adminsFromElsewhere(this.userRepository.manager, businessId)
        ).includes(id))
    )
      return user;
    throw new NotFoundException('El usuario indicado no existe.');
  }

  /** Con otro rol trabaja en su sede, y sus salas y ventanillas son de allá. */
  private checkRoleFromAnotherSite(
    actor: AuthenticatedUser,
    target: User,
    dto: UpdateUserDto,
  ): Rejection | null {
    if (
      target.businessId === actor.businessId ||
      dto.role === undefined ||
      dto.role === target.role
    )
      return null;
    return {
      reason: `La cuenta de ${target.fullName} es de otra sede: su rol se cambia desde allá.`,
      status: 400,
    };
  }

  /** El usuario es único en TODA la plataforma (SPEC-02 v3), no solo en el negocio. */
  private async ensureUsernameFree(username: string, exceptId?: string) {
    const taken = await this.userRepository.existsBy({
      username: username.trim().toLowerCase(),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) {
      throw new BadRequestException(
        'Ese nombre de usuario ya está en uso. Elige otro.',
      );
    }
  }

  private requireBusiness(actor: AuthenticatedUser): string {
    if (!actor.businessId)
      throw new ForbiddenException('Esta acción es de un negocio.');
    return actor.businessId;
  }

  /** Quién hizo la acción, desde dónde y en qué negocio. */
  private signature(
    actor: AuthenticatedUser,
    ip: string | null,
  ): SecurityEventSignature {
    return {
      businessId: actor.businessId,
      userId: actor.id,
      userName: actor.fullName,
      ip,
    };
  }

  private toActor(user: AuthenticatedUser): Actor {
    return { id: user.id, role: user.role, sections: user.sections };
  }

  private throwIfRejected(rejection: Rejection | null) {
    if (!rejection) return;
    throw rejection.status === 403
      ? new ForbiddenException(rejection.reason)
      : new BadRequestException(
          rejection.code
            ? {
                statusCode: 400,
                code: rejection.code,
                message: rejection.reason,
              }
            : rejection.reason,
        );
  }
}

const pickReach = ({ id, organizationId }: User) => ({ id, organizationId });

export interface DeskOfUser {
  id: string;
  name: string;
  number: number | null;
}

const toReferralOffice = (o: Office) => ({
  id: o.id,
  name: o.name,
  number: effectiveNumber(o),
});
