import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { normalizedName } from '../common/helpers/normalized-name';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import {
  Service,
  SERVICE_NAME_UNIQUE,
  SERVICE_PREFIX_UNIQUE,
} from './entities/service.entity';

export const SERVICE_NOT_FOUND = 'El servicio indicado no existe.';
const nameTaken = (name: string) => `Ya existe un servicio llamado "${name}".`;
const prefixTaken = (prefix: string) =>
  `El prefijo ${prefix} ya lo usa otro servicio.`;

/** Catálogo de servicios del negocio (SPEC-04). */
@Injectable()
export class ServicesService {
  private readonly logger = new Logger(ServicesService.name);

  constructor(
    @InjectRepository(Service)
    private readonly serviceRepository: Repository<Service>,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  findAll(user: AuthenticatedUser, all = false) {
    const businessId = requireBusiness(user);
    if (all) assertAnySection(user, 'services', 'offices', 'professionals');
    return this.serviceRepository
      .find({
        where: { businessId, ...(all ? {} : { isActive: true }) },
        order: { name: 'ASC' },
      })
      .then((services) => services.map(toPublicService));
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateServiceDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const prefix = dto.prefix.toUpperCase();
    await this.ensureNameFree(businessId, dto.name);
    await this.ensurePrefixFree(businessId, prefix);

    const service = this.serviceRepository.create({
      businessId,
      name: dto.name,
      prefix,
      queueMode: dto.queueMode,
      isActive: dto.isActive ?? true,
    });
    await this.save(service);

    await this.record(user, ip, EVENTS.SERVICIO_CREADO, service.name, {
      prefix: service.prefix,
      queueMode: service.queueMode,
    });
    return toPublicService(service);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateServiceDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const service = await this.findInBusiness(businessId, id);
    const before = toPublicService(service);

    if (dto.name !== undefined) {
      await this.ensureNameFree(businessId, dto.name, id);
      service.name = dto.name;
    }
    if (dto.prefix !== undefined) {
      const prefix = dto.prefix.toUpperCase();
      // El número del turno sigue donde iba el prefijo nuevo (módulo 6).
      if (prefix !== service.prefix)
        await this.ensurePrefixFree(businessId, prefix, id);
      service.prefix = prefix;
    }
    if (dto.queueMode !== undefined && dto.queueMode !== service.queueMode) {
      this.ensureQueueModeCanChange(service);
      service.queueMode = dto.queueMode;
    }
    if (dto.isActive === false && service.isActive)
      this.ensureCanBeDeactivated(service);
    if (dto.isActive !== undefined) service.isActive = dto.isActive;

    await this.save(service);

    const after = toPublicService(service);
    await this.record(user, ip, EVENTS.SERVICIO_ACTUALIZADO, service.name, {
      changes: changedFields(before, after),
      ...(dto.isActive === undefined
        ? {}
        : { estado: dto.isActive ? 'activado' : 'desactivado' }),
    });
    return after;
  }

  /**
   * Borra un servicio que nunca operó. Sus consultorios se conservan y quedan
   * sin servicio (la FK es `ON DELETE SET NULL`, en el mismo DELETE).
   */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const service = await this.findInBusiness(businessId, id);
    this.ensureCanBeDeleted(service);

    try {
      await this.serviceRepository.delete({ id, businessId });
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
    await this.record(user, ip, EVENTS.SERVICIO_ELIMINADO, service.name);
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  async findInBusiness(businessId: string, id: string): Promise<Service> {
    const service = await this.serviceRepository.findOneBy({ id, businessId });
    if (!service) throw new NotFoundException(SERVICE_NOT_FOUND);
    return service;
  }

  // --- Reglas que completan módulos posteriores (SPEC-04, tabla "Reglas que
  // se activan con módulos posteriores"). Hoy no hay nada que contar. ---

  /**
   * Turnos (módulo 6), citas no canceladas (módulo 5), profesionales
   * (SPEC-06), programas y especialidades (SPEC-05) y televisores (módulo 9)
   * impiden el borrado.
   */
  private ensureCanBeDeleted(service: Service): void {
    void service;
  }

  /** Profesionales y citas vivas (hacia SHARED) o turnos sin médico hoy (hacia BY_PROFESSIONAL). */
  private ensureQueueModeCanChange(service: Service): void {
    void service;
  }

  /** Pacientes en sala hoy (módulo 6). */
  private ensureCanBeDeactivated(service: Service): void {
    void service;
  }

  // ---

  private async ensureNameFree(
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.serviceRepository.existsBy({
      businessId,
      nameKey: normalizedName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(nameTaken(name.trim()));
  }

  private async ensurePrefixFree(
    businessId: string,
    prefix: string,
    exceptId?: string,
  ) {
    const taken = await this.serviceRepository.existsBy({
      businessId,
      prefix,
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(prefixTaken(prefix));
  }

  /** La base defiende las unicidades si dos guardan a la vez: mismo mensaje. */
  private async save(service: Service) {
    try {
      await this.serviceRepository.save(service);
    } catch (error) {
      if (isUniqueViolation(error, SERVICE_NAME_UNIQUE))
        throw new BadRequestException(nameTaken(service.name));
      if (isUniqueViolation(error, SERVICE_PREFIX_UNIQUE))
        throw new BadRequestException(prefixTaken(service.prefix));
      handleDBErrors(error, this.logger);
    }
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    type: (typeof EVENTS)[keyof typeof EVENTS],
    identifier: string,
    detail?: Record<string, unknown>,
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

export function toPublicService(service: Service) {
  return {
    id: service.id,
    name: service.name,
    prefix: service.prefix,
    queueMode: service.queueMode,
    isActive: service.isActive,
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
  };
}
