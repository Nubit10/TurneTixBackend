import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { UserSite } from '../auth/entities/user-site.entity';
import { signatureOf } from '../auth/helpers/business-scope';
import {
  SITE_WITHOUT_ADMIN,
  sitesByUser,
  sitesWithoutAdmin,
  withoutAdminMessage,
} from '../auth/helpers/site-reach';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { Business } from '../businesses/entities/business.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { UsersService } from '../users/users.service';
import { RECENT_DAYS } from './client-reader.service';
import { OwnersService } from './owners.service';
import type {
  CreatePlatformUserDto,
  ListPlatformUsersDto,
  UpdatePlatformUserDto,
} from './dto/platform-user.dto';

const RECENT = `u.lastLoginAt > now() - interval '${RECENT_DAYS} days'`;
const ONLY_ADMINS = 'Solo un administrador puede llevar varias sedes.';

/** Las sedes que una cuenta va a llevar, ya comprobadas. */
interface NewReach {
  organizationId: string | null;
  businessId: string;
  /** Además de `businessId`. */
  others: string[];
  added: string[];
  removed: string[];
}

/**
 * Las cuentas de todos los clientes, para el dueño de Turnetix (SPEC-56). Crear
 * y cambiar pasa por `UsersService`: las mismas reglas y la misma auditoría que
 * dentro de la institución.
 */
@Injectable()
export class PlatformUsersService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly owners: OwnersService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async findAll({ limit = 50, offset = 0, ...filters }: ListPlatformUsersDto) {
    const q = this.base();
    if (filters.q)
      for (const [i, word] of filters.q.trim().split(/\s+/).entries())
        q.andWhere(
          `(u.fullName ILIKE :w${i} OR u.username ILIKE :w${i} OR b.name ILIKE :w${i} OR o.name ILIKE :w${i})`,
          { [`w${i}`]: `%${word.replace(/[\\%_]/g, '\\$&')}%` },
        );
    if (filters.clientId) q.andWhere('b.organizationId = :clientId', filters);
    if (filters.role) q.andWhere('u.role = :role', filters);
    if (filters.severalSites)
      q.andWhere(
        `u.role = :admin AND (u.organizationId IS NOT NULL OR EXISTS (
           SELECT 1 FROM user_sites us WHERE us."userId" = u.id))`,
        { admin: UserRole.ADMIN },
      );
    const counts = await q
      .clone()
      .select('COUNT(*)::int', 'total')
      .addSelect('COUNT(*) FILTER (WHERE u.isActive)::int', 'active')
      .addSelect(
        `COUNT(*) FILTER (WHERE u.isActive AND ${RECENT})::int`,
        'recent',
      )
      .getRawOne<{ total: number; active: number; recent: number }>();
    if (filters.state === 'off') q.andWhere('NOT u.isActive');
    if (filters.state === 'in') q.andWhere(`u.isActive AND ${RECENT}`);
    if (filters.state === 'out')
      q.andWhere(`u.isActive AND (${RECENT}) IS NOT TRUE`);
    const [rows, total] = await q
      .orderBy('o.name', 'ASC')
      .addOrderBy('b.name', 'ASC')
      .addOrderBy('u.fullName', 'ASC')
      .take(Math.min(limit, 200))
      .skip(offset)
      .getManyAndCount();
    return { total, counts, users: await this.publicRows(rows) };
  }

  async create(
    actor: AuthenticatedUser,
    dto: CreatePlatformUserDto,
    ip: string | null,
  ) {
    const site = await this.dataSource.manager.findOneBy(Business, {
      id: dto.siteId,
    });
    if (!site) throw new BadRequestException('La sede elegida no existe.');
    const { role } = dto;
    const wanted = asksForSites(dto);
    if (wanted && role !== UserRole.ADMIN)
      throw new BadRequestException(ONLY_ADMINS);
    if (role === UserRole.OWNER)
      return this.findOne(await this.owners.create(actor, site, dto, ip));
    // Se comprueba antes de crear la cuenta: o queda completa, o no queda.
    const reach = wanted ? await this.reachFor(null, site, dto) : null;
    const created = await this.users.create(
      asAdminOf(actor, site),
      {
        fullName: dto.fullName,
        username: dto.username,
        password: dto.password,
        role,
      },
      ip,
    );
    if (reach) await this.writeReach(actor, created, reach, ip);
    return this.findOne(created.id);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePlatformUserDto,
    ip: string | null,
  ) {
    const user = await this.row(id);
    const { allSites, siteIds, ...changes } = dto;
    const wanted = asksForSites(dto);
    if (wanted && user.role !== UserRole.ADMIN)
      throw new BadRequestException(ONLY_ADMINS);
    if (user.role === UserRole.OWNER) {
      await this.owners.update(actor, id, changes, ip);
      return this.findOne(id);
    }
    const reach = wanted
      ? await this.reachFor(user, user.business!, { allSites, siteIds })
      : null;
    if (Object.values(changes).some((value) => value !== undefined))
      await this.users.update(
        asAdminOf(actor, user.business!),
        id,
        changes,
        ip,
      );
    if (reach) await this.writeReach(actor, user, reach, ip);
    return this.findOne(id);
  }

  /**
   * SPEC-65: las sedes que va a llevar, solo del mismo cliente. Si le quita una
   * a su único administrador activo, 400 y no cambia nada.
   */
  private async reachFor(
    user: User | null,
    home: Business,
    { allSites, siteIds }: { allSites?: boolean; siteIds?: string[] },
  ): Promise<NewReach> {
    const { organizationId } = home;
    if (!!allSites === !!siteIds || !organizationId)
      throw new BadRequestException(
        'Indica si administra todas las sedes o cuáles, una de las dos.',
      );
    const m = this.dataSource.manager;
    const all = await m.find(Business, {
      where: { organizationId },
      select: { id: true },
    });
    const wanted = siteIds ?? all.map((s) => s.id);
    if (wanted.some((id) => !all.some((s) => s.id === id)))
      throw new BadRequestException(
        'Una de las sedes elegidas no es de este cliente.',
      );
    const before = user
      ? ((await sitesByUser(m, [user.id])).get(user.id) ?? []).map((s) => s.id)
      : [];
    const removed = before.filter((id) => !wanted.includes(id));
    if (user?.isActive) {
      const alone = await sitesWithoutAdmin(m, removed, user.id);
      if (alone.length)
        throw new BadRequestException({
          statusCode: 400,
          code: SITE_WITHOUT_ADMIN,
          message: withoutAdminMessage(alone.map((s) => s.name)),
        });
    }
    // Sin la suya, su cuenta pasa a la primera de las elegidas.
    const businessId = wanted.includes(home.id) ? home.id : wanted[0];
    return {
      organizationId: allSites ? organizationId : null,
      businessId,
      others: allSites ? [] : wanted.filter((id) => id !== businessId),
      added: wanted.filter((id) => !before.includes(id)),
      removed,
    };
  }

  private async writeReach(
    actor: AuthenticatedUser,
    user: { id: string; username: string },
    { organizationId, businessId, others, added, removed }: NewReach,
    ip: string | null,
  ) {
    await this.dataSource.transaction(async (m) => {
      await m.update(User, user.id, { organizationId, businessId });
      await m.delete(UserSite, { userId: user.id });
      if (others.length)
        await m.insert(
          UserSite,
          others.map((id) => ({ userId: user.id, businessId: id })),
        );
    });
    // Queda en la auditoría de cada sede que gana o pierde.
    for (const [ids, change] of [
      [added, 'agregada'],
      [removed, 'quitada'],
    ] as const)
      for (const id of ids)
        await this.securityEvents.record({
          ...signatureOf(actor, ip),
          businessId: id,
          type: EVENTS.USUARIO_ACTUALIZADO,
          success: true,
          identifier: user.username,
          detail: { sede: change, todas: !!organizationId },
        });
  }

  private async findOne(id: string) {
    return (await this.publicRows([await this.row(id)]))[0];
  }

  private async publicRows(users: User[]) {
    const sites = await sitesByUser(
      this.dataSource.manager,
      users.map((u) => u.id),
    );
    return users.map((u) => publicRow(u, sites.get(u.id) ?? []));
  }

  private async row(id: string) {
    const user = await this.base().andWhere('u.id = :id', { id }).getOne();
    if (!user) throw new NotFoundException('La cuenta indicada no existe.');
    return user;
  }

  /** Las cuentas de los clientes; las de Turnetix no salen aquí. */
  private base() {
    return this.dataSource.manager
      .createQueryBuilder(User, 'u')
      .innerJoinAndSelect('u.business', 'b')
      .leftJoinAndSelect('b.organization', 'o')
      .where('u.role <> :platform', { platform: UserRole.SUPER_ADMIN });
  }
}

/** Quien actúa, como administrador de esa sede: el dueño de Turnetix alcanza cualquier cuenta. */
const asAdminOf = (
  actor: AuthenticatedUser,
  site: Business,
): AuthenticatedUser =>
  Object.assign(Object.create(User.prototype) as AuthenticatedUser, actor, {
    role: UserRole.ADMIN,
    businessId: site.id,
    organizationId: site.organizationId,
  });

const asksForSites = (dto: { allSites?: boolean; siteIds?: string[] }) =>
  dto.allSites !== undefined || dto.siteIds !== undefined;

const publicRow = (u: User, sites: { id: string; name: string }[]) => ({
  id: u.id,
  fullName: u.fullName,
  username: u.username,
  role: u.role,
  isActive: u.isActive,
  /** Todas las del cliente, también las que se abran después. */
  allSites: u.role === UserRole.ADMIN && !!u.organizationId,
  /** Todas a las que llega, con la suya. El dueño no lleva ninguna. */
  sites: u.role === UserRole.OWNER ? [] : sites,
  lastLoginAt: u.lastLoginAt,
  createdAt: u.createdAt,
  site: {
    id: u.business!.id,
    name: u.business!.name,
    city: u.business!.city,
    isActive: u.business!.isActive,
  },
  client: u.business!.organization
    ? {
        id: u.business!.organization.id,
        name: u.business!.organization.name,
      }
    : null,
});
