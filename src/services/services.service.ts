import { ScreenGroupService } from '../screen-groups/entities/screen-group-service.entity';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import {
  Appointment,
  APPOINTMENT_SERVICE_FK,
} from '../appointments/entities/appointment.entity';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { isForeignKeyViolation } from '../common/helpers/is-foreign-key-violation';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { normalizedName } from '../common/helpers/normalized-name';
import {
  Professional,
  PROFESSIONAL_SERVICE_FK,
} from '../professionals/entities/professional.entity';
import {
  Program,
  PROGRAM_SERVICE_FK,
} from '../programs/entities/program.entity';
import {
  Specialty,
  SPECIALTY_SERVICE_FK,
} from '../specialties/entities/specialty.entity';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { CreateServiceDto } from './dto/create-service.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { QueueMode } from './interfaces/queue-mode';
import {
  Service,
  SERVICE_NAME_UNIQUE,
  SERVICE_PREFIX_UNIQUE,
} from './entities/service.entity';

export const SERVICE_NOT_FOUND = 'El servicio indicado no existe.';
const nameTaken = (name: string) => `Ya existe un servicio llamado "${name}".`;
const prefixTaken = (prefix: string) =>
  `El prefijo ${prefix} ya lo usa otro servicio.`;
const hasAppointments = (name: string) =>
  `${name} tiene citas agendadas. Cancélalas o desactiva el servicio.`;
const hasAppointmentHistory = (name: string) =>
  `${name} tiene citas en su historial; desactívalo en lugar de borrarlo.`;
const scheduledWithoutDoctor = (name: string, count: number) =>
  `${name} tiene ${count} cita(s) agendada(s) que quedarían sin doctor. Atiéndelas o cancélalas antes de pasarlo a ventanilla.`;
const HAS_PROGRAMS = 'Este servicio no se puede borrar porque tiene programas.';
const hasProfessionals = (name: string, count: number) =>
  `${name} tiene ${count} profesional(es) asignado(s). Muévelos a otro servicio antes de eliminarlo.`;
const sharedWithProfessionals = (name: string, count: number) =>
  `${name} tiene ${count} profesional(es) asignado(s), y un servicio de ventanilla no lleva profesionales. Muévelos a otro servicio antes de cambiar el modo de fila.`;
const HAS_SPECIALTIES =
  'Este servicio no se puede borrar porque tiene especialidades.';

/** Catálogo de servicios del negocio (SPEC-04). */

const USED_BY_SCREEN =
  'Este servicio no se puede borrar porque lo usa un televisor.';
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
      await this.ensureQueueModeCanChange(service, dto.queueMode);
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
    await this.ensureCanBeDeleted(service);

    try {
      await this.serviceRepository.delete({ id, businessId });
    } catch (error) {
      // Las FK RESTRICT son el respaldo: si alguien crea un programa o una
      // especialidad entre la comprobación y el borrado, el mismo aviso.
      if (isForeignKeyViolation(error, PROFESSIONAL_SERVICE_FK))
        throw new BadRequestException(
          hasProfessionals(service.name, await this.professionalsOf(service)),
        );
      if (isForeignKeyViolation(error, PROGRAM_SERVICE_FK))
        throw new BadRequestException(HAS_PROGRAMS);
      // Solo quedan citas canceladas: el historial no se borra.
      if (isForeignKeyViolation(error, APPOINTMENT_SERVICE_FK))
        throw new BadRequestException(hasAppointmentHistory(service.name));
      if (isForeignKeyViolation(error, SPECIALTY_SERVICE_FK))
        throw new BadRequestException(HAS_SPECIALTIES);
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
   * Médicos, activos o no (SPEC-06), programas y especialidades (SPEC-05) y
   * citas no canceladas (SPEC-08) y los grupos de TV que lo cubren
   * (SPEC-21) impiden el borrado.
   */
  private async ensureCanBeDeleted(service: Service): Promise<void> {
    const where = { businessId: service.businessId, serviceId: service.id };
    const manager = this.serviceRepository.manager;
    const professionals = await this.professionalsOf(service);
    if (professionals > 0)
      throw new BadRequestException(
        hasProfessionals(service.name, professionals),
      );
    if (await manager.existsBy(Program, where))
      throw new BadRequestException(HAS_PROGRAMS);
    if (await manager.existsBy(Specialty, where))
      throw new BadRequestException(HAS_SPECIALTIES);
    if (
      await manager.existsBy(Appointment, {
        ...where,
        status: Not(AppointmentStatus.CANCELLED),
      })
    )
      throw new BadRequestException(hasAppointments(service.name));
    if (await manager.existsBy(ScreenGroupService, { serviceId: service.id }))
      throw new BadRequestException(USED_BY_SCREEN);
  }

  /**
   * Hacia SHARED: un servicio de ventanilla no lleva médicos (SPEC-06) ni
   * citas por atender (SPEC-08). Hacia BY_PROFESSIONAL: turnos sin médico hoy
   * (módulo 6).
   */
  private async ensureQueueModeCanChange(
    service: Service,
    next: QueueMode,
  ): Promise<void> {
    if (next !== QueueMode.SHARED) return;
    const professionals = await this.professionalsOf(service);
    if (professionals > 0)
      throw new BadRequestException(
        sharedWithProfessionals(service.name, professionals),
      );
    const scheduled = await this.serviceRepository.manager.countBy(
      Appointment,
      {
        businessId: service.businessId,
        serviceId: service.id,
        status: AppointmentStatus.SCHEDULED,
      },
    );
    if (scheduled > 0)
      throw new BadRequestException(
        scheduledWithoutDoctor(service.name, scheduled),
      );
  }

  /** Médicos del servicio, activos o no. */
  private professionalsOf(service: Service): Promise<number> {
    return this.serviceRepository.manager.countBy(Professional, {
      businessId: service.businessId,
      serviceId: service.id,
    });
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
