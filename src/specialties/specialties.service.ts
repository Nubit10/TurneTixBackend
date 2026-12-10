import { ScreenGroupSpecialty } from '../screen-groups/entities/screen-group-specialty.entity';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  catalogNameKey,
  sanitizeName,
  sortByName,
} from '../common/helpers/catalog-name';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { isForeignKeyViolation } from '../common/helpers/is-foreign-key-violation';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import {
  PROFESSIONAL_SPECIALTY_FK,
  ProfessionalSpecialty,
} from '../professionals/entities/professional-specialty.entity';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { ServicesService } from '../services/services.service';
import { CreateSpecialtyDto } from './dto/create-specialty.dto';
import { UpdateSpecialtyDto } from './dto/update-specialty.dto';
import { Specialty, SPECIALTY_NAME_UNIQUE } from './entities/specialty.entity';

export const SPECIALTY_NOT_FOUND = 'La especialidad indicada no existe.';
const HAS_PROFESSIONALS =
  'Esta especialidad no se puede borrar porque tiene médicos asociados.';
const nameTaken = (name: string) =>
  `Ya existe una especialidad llamada "${sanitizeName(name)}" en este servicio.`;

/** Catálogo de especialidades de cada servicio (SPEC-05). */

const USED_BY_SCREEN =
  'Esta especialidad no se puede borrar porque la usa un televisor.';
@Injectable()
export class SpecialtiesService {
  private readonly logger = new Logger(SpecialtiesService.name);

  constructor(
    @InjectRepository(Specialty)
    private readonly specialtyRepository: Repository<Specialty>,
    private readonly servicesService: ServicesService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Activas e inactivas: el panel las necesita para volver a activarlas. */
  async findAll(user: AuthenticatedUser, serviceId?: string) {
    const businessId = requireBusiness(user);
    const specialties = await this.specialtyRepository.findBy({
      businessId,
      ...(serviceId ? { serviceId } : {}),
    });
    return sortByName(specialties).map(toPublicSpecialty);
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateSpecialtyDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    // Activo o no: a un servicio desactivado se le pueden preparar especialidades.
    await this.servicesService.findInBusiness(businessId, dto.serviceId);
    await this.ensureNameFree(businessId, dto.serviceId, dto.name);

    const specialty = this.specialtyRepository.create({
      businessId,
      serviceId: dto.serviceId,
      name: dto.name,
      isActive: true,
    });
    await this.save(specialty);

    await this.record(user, ip, EVENTS.ESPECIALIDAD_CREADA, specialty.name, {
      serviceId: specialty.serviceId,
    });
    return toPublicSpecialty(specialty);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSpecialtyDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const specialty = await this.findInBusiness(businessId, id);
    const before = toPublicSpecialty(specialty);

    if (dto.name !== undefined) {
      await this.ensureNameFree(businessId, specialty.serviceId, dto.name, id);
      specialty.name = dto.name;
    }
    if (dto.isActive !== undefined) specialty.isActive = dto.isActive;

    await this.save(specialty);

    const after = toPublicSpecialty(specialty);
    await this.record(
      user,
      ip,
      EVENTS.ESPECIALIDAD_ACTUALIZADA,
      specialty.name,
      {
        changes: changedFields(before, after),
        ...(dto.isActive === undefined
          ? {}
          : { estado: dto.isActive ? 'activado' : 'desactivado' }),
      },
    );
    return after;
  }

  /** La borra de verdad, solo si nadie la usa; si no, se desactiva. */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    // El nombre se lee antes de borrar, para que el apunte lo tenga.
    const specialty = await this.findInBusiness(businessId, id);
    await this.ensureCanBeDeleted(specialty);

    // Los médicos se cuentan en la misma transacción que el borrado; la FK
    // RESTRICT es el respaldo si alguien se lo asigna entre medias.
    try {
      await this.specialtyRepository.manager.transaction(async (manager) => {
        if (await manager.existsBy(ProfessionalSpecialty, { specialtyId: id }))
          throw new BadRequestException(HAS_PROFESSIONALS);
        await manager.delete(Specialty, { id, businessId });
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (isForeignKeyViolation(error, PROFESSIONAL_SPECIALTY_FK))
        throw new BadRequestException(HAS_PROFESSIONALS);
      handleDBErrors(error, this.logger);
    }
    await this.record(user, ip, EVENTS.ESPECIALIDAD_ELIMINADA, specialty.name);
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  async findInBusiness(businessId: string, id: string): Promise<Specialty> {
    const specialty = await this.specialtyRepository.findOneBy({
      id,
      businessId,
    });
    if (!specialty) throw new NotFoundException(SPECIALTY_NOT_FOUND);
    return specialty;
  }

  // --- Reglas que completan módulos posteriores (SPEC-05): los grupos de TV
  // (SPEC-21). ---

  /**
   * Televisores que la cubren (módulo 9: "…porque la usa un televisor.").
   * Los médicos (SPEC-06) se cuentan en `remove`, dentro de la transacción.
   */
  private async ensureCanBeDeleted(specialty: Specialty): Promise<void> {
    if (
      await this.specialtyRepository.manager.existsBy(ScreenGroupSpecialty, {
        specialtyId: specialty.id,
      })
    )
      throw new BadRequestException(USED_BY_SCREEN);
  }

  // ---

  private async ensureNameFree(
    businessId: string,
    serviceId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.specialtyRepository.existsBy({
      businessId,
      serviceId,
      nameKey: catalogNameKey(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(nameTaken(name));
  }

  /** Si dos guardan a la vez y gana el índice único: el mismo mensaje. */
  private async save(specialty: Specialty) {
    try {
      await this.specialtyRepository.save(specialty);
    } catch (error) {
      if (isUniqueViolation(error, SPECIALTY_NAME_UNIQUE))
        throw new BadRequestException(nameTaken(specialty.name));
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

export function toPublicSpecialty(specialty: Specialty) {
  return {
    id: specialty.id,
    name: specialty.name,
    serviceId: specialty.serviceId,
    isActive: specialty.isActive,
    createdAt: specialty.createdAt,
    updatedAt: specialty.updatedAt,
  };
}
