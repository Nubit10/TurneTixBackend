import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { hashPassword } from '../auth/helpers/passwords';
import { UserRole } from '../auth/interfaces/user-role';
import { BusinessesService } from '../businesses/businesses.service';
import { Business } from '../businesses/entities/business.entity';

/**
 * Datos de arranque, idempotentes (no pisa nada que ya exista):
 * - El super administrador, si no hay ninguno (SEED_SUPER_ADMIN_*).
 * - Solo en STAGE=dev: un negocio de prueba con su administrador
 *   (SEED_BUSINESS_*), para que el frontend tenga con qué entrar. Su usuario
 *   por defecto es `admin.<código>`.
 */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    private readonly businessesService: BusinessesService,
    private readonly configService: ConfigService,
  ) {}

  async onApplicationBootstrap() {
    await this.seedSuperAdmin();
    if (this.configService.get<string>('STAGE') === 'dev')
      await this.seedTestBusiness();
  }

  private async seedSuperAdmin() {
    const username = this.configService.get<string>(
      'SEED_SUPER_ADMIN_USERNAME',
    );
    const password = this.configService.get<string>(
      'SEED_SUPER_ADMIN_PASSWORD',
    );
    if (!username || !password) return;

    if (await this.userRepository.existsBy({ role: UserRole.SUPER_ADMIN }))
      return;

    await this.userRepository.save(
      this.userRepository.create({
        businessId: null,
        fullName: 'Super administrador',
        username,
        password: await hashPassword(password),
        role: UserRole.SUPER_ADMIN,
        sections: null,
      }),
    );
    this.logger.log(`Super administrador "${username}" creado.`);
  }

  private async seedTestBusiness() {
    const code = this.configService.get<string>('SEED_BUSINESS_CODE');
    const password = this.configService.get<string>(
      'SEED_BUSINESS_ADMIN_PASSWORD',
    );
    if (!code || !password) return;

    if (await this.businessRepository.existsBy({ code })) return;

    // El usuario es único en la plataforma: no puede ser un "admin" genérico.
    const username =
      this.configService.get<string>('SEED_BUSINESS_ADMIN_USERNAME') ??
      `admin.${code}`;

    await this.businessesService.create({
      name:
        this.configService.get<string>('SEED_BUSINESS_NAME') ??
        'Negocio de prueba',
      code,
      admin: { fullName: 'Administrador de prueba', username, password },
    });
    this.logger.log(
      `Negocio de prueba "${code}" creado (usuario: ${username}).`,
    );
  }
}
