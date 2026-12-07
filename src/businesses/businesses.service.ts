import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { SettingsService } from '../settings/settings.service';
import { DataSource, Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { hashPassword } from '../auth/helpers/passwords';
import { toPublicUser } from '../auth/helpers/public-user';
import { UserRole } from '../auth/interfaces/user-role';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { CreateBusinessDto } from './dto/create-business.dto';
import { UpdateBusinessDto } from './dto/update-business.dto';
import { Business } from './entities/business.entity';

@Injectable()
export class BusinessesService {
  private readonly logger = new Logger(BusinessesService.name);

  constructor(
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    private readonly dataSource: DataSource,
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

  /** Crea el negocio y su primer administrador en una sola transacción. */
  async create(dto: CreateBusinessDto) {
    const code = dto.code.trim().toLowerCase();
    if (await this.businessRepository.existsBy({ code })) {
      throw new BadRequestException('Ya existe un negocio con ese código.');
    }

    const adminUsername = dto.admin.username.trim().toLowerCase();
    if (
      await this.dataSource
        .getRepository(User)
        .existsBy({ username: adminUsername })
    ) {
      throw new BadRequestException(
        'El usuario del administrador ya está en uso. Elige otro.',
      );
    }

    const passwordHash = await hashPassword(dto.admin.password);

    try {
      return await this.dataSource.transaction(async (manager) => {
        const business = await manager.save(
          manager.create(Business, {
            name: dto.name,
            code,
            timeZone: dto.timeZone ?? 'America/Bogota',
          }),
        );
        const admin = await manager.save(
          manager.create(User, {
            businessId: business.id,
            fullName: dto.admin.fullName,
            username: dto.admin.username,
            password: passwordHash,
            role: UserRole.ADMIN,
            sections: null,
          }),
        );
        // Nace con sus ajustes de partida (SPEC-07), en la misma transacción.
        await SettingsService.createFor(manager, business);
        return { ...business, admin: toPublicUser(admin) };
      });
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }

  async update(id: string, dto: UpdateBusinessDto) {
    const business = await this.findOne(id);
    this.businessRepository.merge(business, dto);
    try {
      return await this.businessRepository.save(business);
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
  }
}
