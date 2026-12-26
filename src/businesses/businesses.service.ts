import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { SettingsService } from '../settings/settings.service';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { hashPassword } from '../auth/helpers/passwords';
import { toPublicUser } from '../auth/helpers/public-user';
import { UserRole } from '../auth/interfaces/user-role';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { Organization } from '../platform/entities/organization.entity';
import { BusinessAdminDto, CreateBusinessDto } from './dto/create-business.dto';
import { UpdateBusinessDto } from './dto/update-business.dto';
import { Business } from './entities/business.entity';
import { BusinessLogo } from '../brand/entities/business-logo.entity';
import { toBrandLogo } from '../brand/helpers/brand-logo';
import { RealtimeService } from '../realtime/realtime.service';

export interface NewSite {
  organizationId: string;
  name: string;
  code: string;
  timeZone?: string;
  city?: string | null;
  department?: string | null;
  extraScreens?: number;
  createdAt?: Date;
}

@Injectable()
export class BusinessesService {
  private readonly logger = new Logger(BusinessesService.name);

  constructor(
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    private readonly dataSource: DataSource,
    private readonly realtime: RealtimeService,
  ) {}

  findAll() {
    return this.businessRepository.find({ order: { name: 'ASC' } });
  }

  async findOne(id: string) {
    const business = await this.businessRepository.findOneBy({ id });
    if (!business)
      throw new NotFoundException('El negocio indicado no existe.');
    return business;
  }

  /** El usuario es único en toda la plataforma. */
  async ensureUsernameFree(username: string) {
    const taken = await this.dataSource
      .getRepository(User)
      .existsBy({ username: username.trim().toLowerCase() });
    if (taken)
      throw new BadRequestException(
        'El usuario del administrador ya está en uso. Elige otro.',
      );
  }

  /** Una sede con sus ajustes de partida (SPEC-07), en la transacción de quien llama. */
  static async createSite(manager: EntityManager, site: NewSite) {
    const business = await manager.save(
      manager.create(Business, {
        ...site,
        timeZone: site.timeZone ?? 'America/Bogota',
        city: site.city ?? null,
        department: site.department ?? null,
        extraScreens: site.extraScreens ?? 0,
      }),
    );
    await SettingsService.createFor(manager, business);
    return business;
  }

  static async createAdmin(
    manager: EntityManager,
    businessId: string,
    admin: BusinessAdminDto,
    /** Con institución, lleva todas sus sedes, también las futuras (SPEC-56). */
    organizationId: string | null = null,
  ) {
    return manager.save(
      manager.create(User, {
        businessId,
        organizationId,
        fullName: admin.fullName,
        username: admin.username,
        password: await hashPassword(admin.password),
        role: UserRole.ADMIN,
        sections: null,
      }),
    );
  }

  /** El dueño de la institución: su cuenta, sin sedes que administrar (SPEC-65). */
  static async createOwner(
    manager: EntityManager,
    organizationId: string,
    mainSiteId: string,
    owner: BusinessAdminDto,
  ) {
    return manager.save(
      manager.create(User, {
        businessId: mainSiteId,
        organizationId,
        fullName: owner.fullName,
        username: owner.username,
        password: await hashPassword(owner.password),
        role: UserRole.OWNER,
        sections: null,
      }),
    );
  }

  /**
   * Crea el negocio y su primer administrador en una sola transacción. Nace como
   * la única sede de su propio cliente, sin plan (SPEC-56).
   */
  async create(dto: CreateBusinessDto) {
    const code = dto.code.trim().toLowerCase();
    if (await this.businessRepository.existsBy({ code })) {
      throw new BadRequestException('Ya existe un negocio con ese código.');
    }

    await this.ensureUsernameFree(dto.admin.username);

    try {
      return await this.dataSource.transaction(async (manager) => {
        const client = await manager.save(
          manager.create(Organization, { name: dto.name }),
        );
        const business = await BusinessesService.createSite(manager, {
          organizationId: client.id,
          name: dto.name,
          code,
          timeZone: dto.timeZone,
          city: dto.city,
          department: dto.department,
        });
        await manager.update(Organization, client.id, {
          mainSiteId: business.id,
        });
        const admin = await BusinessesService.createAdmin(
          manager,
          business.id,
          dto.admin,
        );
        return { ...business, admin: toPublicUser(admin) };
      });
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  async update(id: string, dto: UpdateBusinessDto) {
    const business = await this.findOne(id);
    const previousName = business.name;
    this.businessRepository.merge(business, dto);
    let saved: Business;
    try {
      saved = await this.businessRepository.save(business);
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
    if (saved.name !== previousName) await this.announceName(saved);
    return saved;
  }

  /**
   * SPEC-45: las pantallas abiertas pintan el nombre nuevo. Va después de
   * guardar: si falla, el nombre ya quedó y sale al recargar.
   */
  private async announceName({ id, name }: Business) {
    try {
      const logo = await this.dataSource
        .getRepository(BusinessLogo)
        .findOneBy({ businessId: id });
      this.realtime.publish(id, {
        type: 'brand.changed',
        name,
        logo: toBrandLogo(logo),
      });
    } catch (error) {
      this.logger.error('No se pudo avisar el cambio de nombre.', error);
    }
  }
}
