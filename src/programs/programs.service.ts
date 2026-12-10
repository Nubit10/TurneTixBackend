import { ScreenGroupProgram } from '../screen-groups/entities/screen-group-program.entity';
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
  PROFESSIONAL_PROGRAM_FK,
  ProfessionalProgram,
} from '../professionals/entities/professional-program.entity';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { ServicesService } from '../services/services.service';
import { CreateProgramDto } from './dto/create-program.dto';
import { UpdateProgramDto } from './dto/update-program.dto';
import { Program, PROGRAM_NAME_UNIQUE } from './entities/program.entity';

export const PROGRAM_NOT_FOUND = 'El programa indicado no existe.';
const HAS_PROFESSIONALS =
  'Este programa no se puede borrar porque tiene médicos asociados.';
const nameTaken = (name: string) =>
  `Ya existe un programa llamado "${sanitizeName(name)}" en este servicio.`;

/** Catálogo de programas de cada servicio (SPEC-05). */

const USED_BY_SCREEN =
  'Este programa no se puede borrar porque lo usa un televisor.';
@Injectable()
export class ProgramsService {
  private readonly logger = new Logger(ProgramsService.name);

  constructor(
    @InjectRepository(Program)
    private readonly programRepository: Repository<Program>,
    private readonly servicesService: ServicesService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Activos e inactivos: el panel los necesita para volver a activarlos. */
  async findAll(user: AuthenticatedUser, serviceId?: string) {
    const businessId = requireBusiness(user);
    const programs = await this.programRepository.findBy({
      businessId,
      ...(serviceId ? { serviceId } : {}),
    });
    return sortByName(programs).map(toPublicProgram);
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateProgramDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    // Activo o no: a un servicio desactivado se le pueden preparar programas.
    await this.servicesService.findInBusiness(businessId, dto.serviceId);
    await this.ensureNameFree(businessId, dto.serviceId, dto.name);

    const program = this.programRepository.create({
      businessId,
      serviceId: dto.serviceId,
      name: dto.name,
      isActive: true,
    });
    await this.save(program);

    await this.record(user, ip, EVENTS.PROGRAMA_CREADO, program.name, {
      serviceId: program.serviceId,
    });
    return toPublicProgram(program);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateProgramDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const program = await this.findInBusiness(businessId, id);
    const before = toPublicProgram(program);

    if (dto.name !== undefined) {
      await this.ensureNameFree(businessId, program.serviceId, dto.name, id);
      program.name = dto.name;
    }
    if (dto.isActive !== undefined) program.isActive = dto.isActive;

    await this.save(program);

    const after = toPublicProgram(program);
    await this.record(user, ip, EVENTS.PROGRAMA_ACTUALIZADO, program.name, {
      changes: changedFields(before, after),
      ...(dto.isActive === undefined
        ? {}
        : { estado: dto.isActive ? 'activado' : 'desactivado' }),
    });
    return after;
  }

  /** Lo borra de verdad, solo si nadie lo usa; si no, se desactiva. */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    // El nombre se lee antes de borrar, para que el apunte lo tenga.
    const program = await this.findInBusiness(businessId, id);
    await this.ensureCanBeDeleted(program);

    // Los médicos se cuentan en la misma transacción que el borrado; la FK
    // RESTRICT es el respaldo si alguien se lo asigna entre medias.
    try {
      await this.programRepository.manager.transaction(async (manager) => {
        if (await manager.existsBy(ProfessionalProgram, { programId: id }))
          throw new BadRequestException(HAS_PROFESSIONALS);
        await manager.delete(Program, { id, businessId });
      });
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      if (isForeignKeyViolation(error, PROFESSIONAL_PROGRAM_FK))
        throw new BadRequestException(HAS_PROFESSIONALS);
      handleDBErrors(error, this.logger);
    }
    await this.record(user, ip, EVENTS.PROGRAMA_ELIMINADO, program.name);
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  async findInBusiness(businessId: string, id: string): Promise<Program> {
    const program = await this.programRepository.findOneBy({ id, businessId });
    if (!program) throw new NotFoundException(PROGRAM_NOT_FOUND);
    return program;
  }

  // --- Reglas que completan módulos posteriores (SPEC-05): los grupos de TV
  // (SPEC-21). ---

  /**
   * Televisores que lo cubren (módulo 9: "…porque lo usa un televisor.").
   * Los médicos (SPEC-06) se cuentan en `remove`, dentro de la transacción.
   */
  private async ensureCanBeDeleted(program: Program): Promise<void> {
    if (
      await this.programRepository.manager.existsBy(ScreenGroupProgram, {
        programId: program.id,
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
    const taken = await this.programRepository.existsBy({
      businessId,
      serviceId,
      nameKey: catalogNameKey(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(nameTaken(name));
  }

  /** Si dos guardan a la vez y gana el índice único: el mismo mensaje. */
  private async save(program: Program) {
    try {
      await this.programRepository.save(program);
    } catch (error) {
      if (isUniqueViolation(error, PROGRAM_NAME_UNIQUE))
        throw new BadRequestException(nameTaken(program.name));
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

export function toPublicProgram(program: Program) {
  return {
    id: program.id,
    name: program.name,
    serviceId: program.serviceId,
    isActive: program.isActive,
    createdAt: program.createdAt,
    updatedAt: program.updatedAt,
  };
}
