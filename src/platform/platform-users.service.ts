import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { Business } from '../businesses/entities/business.entity';
import { UsersService } from '../users/users.service';
import { RECENT_DAYS } from './client-reader.service';
import type {
  CreatePlatformUserDto,
  ListPlatformUsersDto,
  UpdatePlatformUserDto,
} from './dto/platform-user.dto';

const RECENT = `u.lastLoginAt > now() - interval '${RECENT_DAYS} days'`;
const ONLY_ADMINS =
  'Solo un administrador puede ser el dueño de la institución.';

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
    if (filters.owners) q.andWhere('u.organizationId IS NOT NULL');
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
    return { total, counts, users: rows.map(publicRow) };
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
    if (dto.isOwner && dto.role !== UserRole.ADMIN)
      throw new BadRequestException(ONLY_ADMINS);
    const created = await this.users.create(
      asAdminOf(actor, site),
      {
        fullName: dto.fullName,
        username: dto.username,
        password: dto.password,
        role: dto.role,
      },
      ip,
    );
    if (dto.isOwner)
      await this.dataSource.manager.update(User, created.id, {
        organizationId: site.organizationId,
      });
    return this.findOne(created.id);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePlatformUserDto,
    ip: string | null,
  ) {
    const user = await this.row(id);
    const { isOwner, ...changes } = dto;
    if (isOwner && user.role !== UserRole.ADMIN)
      throw new BadRequestException(ONLY_ADMINS);
    if (Object.values(changes).some((value) => value !== undefined))
      await this.users.update(
        asAdminOf(actor, user.business!),
        id,
        changes,
        ip,
      );
    if (isOwner !== undefined && isOwner !== !!user.organizationId)
      await this.dataSource.manager.update(User, id, {
        organizationId: isOwner ? user.business!.organizationId : null,
      });
    return this.findOne(id);
  }

  private async findOne(id: string) {
    return publicRow(await this.row(id));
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

const publicRow = (u: User) => ({
  id: u.id,
  fullName: u.fullName,
  username: u.username,
  role: u.role,
  isActive: u.isActive,
  isOwner: !!u.organizationId,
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
