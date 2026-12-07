import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  Not,
  ObjectLiteral,
  Repository,
} from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  assignmentDiff,
  currentFor,
  sortByName,
} from '../common/helpers/catalog-name';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { isForeignKeyViolation } from '../common/helpers/is-foreign-key-violation';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { normalizedName } from '../common/helpers/normalized-name';
import { Office } from '../offices/entities/office.entity';
import { OfficesService } from '../offices/offices.service';
import { Program } from '../programs/entities/program.entity';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Service } from '../services/entities/service.entity';
import { QueueMode } from '../services/interfaces/queue-mode';
import { ServicesService } from '../services/services.service';
import { Specialty } from '../specialties/entities/specialty.entity';
import { CreateProfessionalDto } from './dto/create-professional.dto';
import { UpdateProfessionalDto } from './dto/update-professional.dto';
import {
  PROFESSIONAL_PROGRAM_FK,
  ProfessionalProgram,
} from './entities/professional-program.entity';
import {
  PROFESSIONAL_SPECIALTY_FK,
  ProfessionalSpecialty,
} from './entities/professional-specialty.entity';
import {
  Professional,
  PROFESSIONAL_NAME_UNIQUE,
} from './entities/professional.entity';
import {
  AssignableItem,
  assignableItems,
  CatalogLabels,
  PROGRAM_LABELS,
  SPECIALTY_LABELS,
} from './helpers/catalog-assignment';
import { fixedOfficeAfterEdit } from './helpers/fixed-office';
import { keepsFixedShift, shiftAfterEdit } from './helpers/fixed-shift';

export const PROFESSIONAL_NOT_FOUND = 'El profesional indicado no existe.';
const nameTaken = (name: string) =>
  `Ya existe un profesional llamado "${name}".`;
const sharedService = (name: string) =>
  `${name} atiende por ventanilla (orden de llegada), así que no lleva profesionales asignados.`;

/** Programas o especialidades: la misma asignación, otra tabla y otros textos. */
export type CatalogKind = 'programs' | 'specialties';

interface KindConfig {
  item: typeof Program | typeof Specialty;
  join: typeof ProfessionalProgram | typeof ProfessionalSpecialty;
  /** Columna de la tabla de unión que apunta al elemento. */
  column: 'programId' | 'specialtyId';
  fk: string;
  labels: CatalogLabels;
  event: (typeof EVENTS)[keyof typeof EVENTS];
  /** Clave de la lista en el apunte de auditoría. */
  detailKey: string;
}

const KINDS: Record<CatalogKind, KindConfig> = {
  programs: {
    item: Program,
    join: ProfessionalProgram,
    column: 'programId',
    fk: PROFESSIONAL_PROGRAM_FK,
    labels: PROGRAM_LABELS,
    event: EVENTS.PROFESIONAL_PROGRAMAS_CAMBIADOS,
    detailKey: 'programas',
  },
  specialties: {
    item: Specialty,
    join: ProfessionalSpecialty,
    column: 'specialtyId',
    fk: PROFESSIONAL_SPECIALTY_FK,
    labels: SPECIALTY_LABELS,
    event: EVENTS.PROFESIONAL_ESPECIALIDADES_CAMBIADAS,
    detailKey: 'especialidades',
  },
};

type CatalogItem = AssignableItem & {
  businessId: string;
  createdAt: Date;
  updatedAt: Date;
};

/** Ficha de los médicos y sus programas/especialidades (SPEC-06). */
@Injectable()
export class ProfessionalsService {
  private readonly logger = new Logger(ProfessionalsService.name);

  constructor(
    @InjectRepository(Professional)
    private readonly professionalRepository: Repository<Professional>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly servicesService: ServicesService,
    private readonly officesService: OfficesService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  // --- Ficha ---

  /** Los inactivos solo para quien administra el catálogo de médicos. */
  async findAll(
    user: AuthenticatedUser,
    query: { serviceId?: string; all?: boolean },
  ) {
    const businessId = requireBusiness(user);
    if (query.all) assertAnySection(user, 'professionals');
    const professionals = await this.professionalRepository.findBy({
      businessId,
      ...(query.all ? {} : { isActive: true }),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    });
    return sortByName(professionals).map(toPublicProfessional);
  }

  async findOne(user: AuthenticatedUser, id: string) {
    return toPublicProfessional(
      await this.findInBusiness(requireBusiness(user), id),
    );
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateProfessionalDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const service = await this.servicesService.findInBusiness(
      businessId,
      dto.serviceId,
    );
    ensureByProfessional(service);
    if (dto.officeId)
      await this.officesService.findInBusiness(businessId, dto.officeId);
    await this.ensureNameFree(businessId, dto.name);

    const fixedShift = dto.fixedShift === true;
    const professional = this.professionalRepository.create({
      businessId,
      name: dto.name,
      serviceId: service.id,
      shift: shiftAfterEdit({ requested: dto.shift, fixed: fixedShift }),
      fixedShift,
      officeId: dto.officeId ?? null,
      // Al crear no se marca: el consultorio fijo se gana corrigiendo al reporte.
      fixedOffice: false,
      isActive: true,
      userId: null,
    });
    await this.save(professional);

    await this.record(user, ip, EVENTS.PROFESIONAL_CREADO, professional.name, {
      shift: professional.shift,
      fixedShift: professional.fixedShift,
    });
    return toPublicProfessional(professional);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateProfessionalDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const professional = await this.findInBusiness(businessId, id);
    const before = await this.legible(professional);

    if (dto.name !== undefined) {
      await this.ensureNameFree(businessId, dto.name, id);
      professional.name = dto.name;
    }

    if (
      dto.serviceId !== undefined &&
      dto.serviceId !== professional.serviceId
    ) {
      const service = await this.servicesService.findInBusiness(
        businessId,
        dto.serviceId,
      );
      ensureByProfessional(service);
      this.ensureCanChangeService(professional, service);
      professional.serviceId = service.id;
    }

    const fixedShift = keepsFixedShift({
      current: professional.fixedShift,
      requested: dto.fixedShift,
    });
    const shift = shiftAfterEdit({ requested: dto.shift, fixed: fixedShift });
    if (shift !== undefined) professional.shift = shift;
    professional.fixedShift = fixedShift;

    const nextOfficeId =
      dto.officeId === undefined ? professional.officeId : dto.officeId;
    const changesOffice = nextOfficeId !== professional.officeId;
    if (changesOffice && nextOfficeId) {
      const office = await this.officesService.findInBusiness(
        businessId,
        nextOfficeId,
      );
      this.ensureCanMoveToOffice(professional, office);
      this.planOfficeMove(professional, office);
    }
    professional.fixedOffice = fixedOfficeAfterEdit({
      current: professional.fixedOffice,
      requested: dto.fixedOffice,
      changesOffice,
      withoutOffice: !nextOfficeId,
    });
    professional.officeId = nextOfficeId;

    const deactivated = dto.isActive === false && professional.isActive;
    if (deactivated) this.ensureCanBeDeactivated(professional);
    if (dto.isActive !== undefined) professional.isActive = dto.isActive;

    await this.save(professional);

    await this.record(
      user,
      ip,
      EVENTS.PROFESIONAL_ACTUALIZADO,
      professional.name,
      { changes: changedFields(before, await this.legible(professional)) },
    );
    if (deactivated) this.afterDeactivated(professional);
    return toPublicProfessional(professional);
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  async findInBusiness(businessId: string, id: string): Promise<Professional> {
    const professional = await this.professionalRepository.findOneBy({
      id,
      businessId,
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    return professional;
  }

  // --- Programas y especialidades del médico ---

  /** Todos los que tiene guardados (también los de un servicio anterior), por nombre. */
  async assignedTo(user: AuthenticatedUser, id: string, kind: CatalogKind) {
    const businessId = requireBusiness(user);
    await this.findInBusiness(businessId, id);
    const items = await this.itemsOf(this.dataSource.manager, kind, id);
    return sortByName(items).map(toPublicItem);
  }

  /**
   * Cambia el conjunto ENTERO de una vez: o entra todo, o no cambia nada. La
   * fila del médico se bloquea, así dos guardados simultáneos van en fila y no
   * chocan en la llave primaria.
   */
  async replaceAssigned(
    user: AuthenticatedUser,
    id: string,
    requestedIds: string[],
    kind: CatalogKind,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const config = KINDS[kind];

    const { professional, items } = await this.dataSource
      .transaction(async (manager) => {
        const professional = await manager.findOne(Professional, {
          where: { id, businessId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);

        const found: CatalogItem[] = requestedIds.length
          ? await manager.findBy<CatalogItem>(config.item, {
              id: In(requestedIds),
              businessId,
            })
          : [];
        const currentIds = await this.assignedIds(manager, kind, id);
        const items = assignableItems({
          requestedIds,
          found,
          currentIds,
          serviceId: professional.serviceId,
          labels: config.labels,
        });

        const { remove, add } = assignmentDiff(
          currentIds,
          items.map((item) => item.id),
        );
        if (remove.length)
          await manager.delete(config.join, {
            professionalId: id,
            [config.column]: In(remove),
          });
        if (add.length)
          await manager
            .createQueryBuilder()
            .insert()
            .into(config.join)
            .values(
              add.map((itemId) => ({
                professionalId: id,
                [config.column]: itemId,
              })),
            )
            .orIgnore()
            .execute();
        return { professional, items };
      })
      .catch((error: unknown) => {
        // Lo borraron entre la lectura y la escritura: el mismo aviso.
        if (isForeignKeyViolation(error, config.fk))
          throw new BadRequestException(config.labels.missing);
        throw error;
      });

    const sorted = sortByName(items);
    await this.record(user, ip, config.event, professional.name, {
      [config.detailKey]: sorted.map((item) => item.name),
    });
    return sorted.map(toPublicItem);
  }

  /**
   * Los VIGENTES de todos los médicos del negocio en una sola lectura (activos
   * y del servicio actual del médico). Los médicos sin ninguno no aparecen.
   */
  async currentByProfessional(user: AuthenticatedUser, kind: CatalogKind) {
    const businessId = requireBusiness(user);
    const config = KINDS[kind];
    const professionals = await this.professionalRepository.find({
      where: { businessId },
      select: { id: true, serviceId: true },
    });
    const rows = await this.dataSource.manager
      .getRepository<ObjectLiteral>(config.join)
      .createQueryBuilder('link')
      .innerJoin(Professional, 'p', 'p.id = link.professionalId')
      .where('p.businessId = :businessId', { businessId })
      .getMany();
    const itemIds = [
      ...new Set(rows.map((row) => row[config.column] as string)),
    ];
    const items: CatalogItem[] = itemIds.length
      ? await this.dataSource.manager.findBy<CatalogItem>(config.item, {
          id: In(itemIds),
          businessId,
        })
      : [];
    const byId = new Map(items.map((item) => [item.id, item]));

    const result: Record<string, ReturnType<typeof toPublicItem>[]> = {};
    for (const professional of professionals) {
      const own = rows
        .filter((row) => row.professionalId === professional.id)
        .map((row) => byId.get(row[config.column] as string))
        .filter((item): item is CatalogItem => item !== undefined);
      const current = currentFor(professional.serviceId, own);
      if (current.length)
        result[professional.id] = sortByName(current).map(toPublicItem);
    }
    return result;
  }

  private async assignedIds(
    manager: EntityManager,
    kind: CatalogKind,
    professionalId: string,
  ): Promise<string[]> {
    const config = KINDS[kind];
    const rows = await manager
      .getRepository<ObjectLiteral>(config.join)
      .findBy({ professionalId });
    return rows.map((row) => row[config.column] as string);
  }

  private async itemsOf(
    manager: EntityManager,
    kind: CatalogKind,
    professionalId: string,
  ): Promise<CatalogItem[]> {
    const ids = await this.assignedIds(manager, kind, professionalId);
    if (!ids.length) return [];
    return manager.findBy<CatalogItem>(KINDS[kind].item, { id: In(ids) });
  }

  // --- Reglas que completan módulos posteriores (SPEC-06, tabla "Reglas que
  // se activan con módulos posteriores"). Hoy no hay nada que contar. ---

  /**
   * Citas programadas de hoy en adelante (módulo 5) y pacientes sin cerrar
   * hacia un servicio fuera de uso (módulo 6).
   */
  private ensureCanChangeService(
    professional: Professional,
    service: Service,
  ): void {
    void professional;
    void service;
  }

  /** Consultorio fuera de uso con pacientes sin cerrar hoy (módulo 6). */
  private ensureCanMoveToOffice(
    professional: Professional,
    office: Office,
  ): void {
    void professional;
    void office;
  }

  /**
   * Cupo del consultorio: hasta 2 médicos por puerta y jornada, y solo ocupa
   * quien tiene citas (módulo 5). Sin citas nadie ocupa: siempre entra.
   */
  private planOfficeMove(professional: Professional, office: Office): void {
    void professional;
    void office;
  }

  /** Pacientes sin cerrar hoy (módulo 6). */
  private ensureCanBeDeactivated(professional: Professional): void {
    void professional;
  }

  /** Revocar sus enlaces y PIN y cerrar su canal en vivo (módulo 7). */
  private afterDeactivated(professional: Professional): void {
    void professional;
  }

  // ---

  private async ensureNameFree(
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.professionalRepository.existsBy({
      businessId,
      nameKey: normalizedName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(nameTaken(name.trim()));
  }

  /** Si dos guardan a la vez y gana el índice único: el mismo mensaje. */
  private async save(professional: Professional) {
    try {
      await this.professionalRepository.save(professional);
    } catch (error) {
      if (isUniqueViolation(error, PROFESSIONAL_NAME_UNIQUE))
        throw new BadRequestException(nameTaken(professional.name));
      handleDBErrors(error, this.logger);
    }
  }

  /** La ficha como la lee una persona: nombres de servicio y consultorio, no ids. */
  private async legible(professional: Professional) {
    const [service, office] = await Promise.all([
      this.dataSource.manager.findOneBy(Service, {
        id: professional.serviceId,
      }),
      professional.officeId
        ? this.dataSource.manager.findOneBy(Office, {
            id: professional.officeId,
          })
        : null,
    ]);
    return {
      name: professional.name,
      service: service?.name ?? null,
      shift: professional.shift,
      fixedShift: professional.fixedShift,
      office: office?.name ?? null,
      fixedOffice: professional.fixedOffice,
      isActive: professional.isActive,
    };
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

function ensureByProfessional(service: Service) {
  if (service.queueMode !== QueueMode.BY_PROFESSIONAL)
    throw new BadRequestException(sharedService(service.name));
}

export function toPublicProfessional(professional: Professional) {
  return {
    id: professional.id,
    name: professional.name,
    serviceId: professional.serviceId,
    shift: professional.shift,
    fixedShift: professional.fixedShift,
    officeId: professional.officeId,
    fixedOffice: professional.fixedOffice,
    isActive: professional.isActive,
    hasAccount: Boolean(professional.userId),
    createdAt: professional.createdAt,
    updatedAt: professional.updatedAt,
  };
}

function toPublicItem(item: CatalogItem) {
  return {
    id: item.id,
    name: item.name,
    serviceId: item.serviceId,
    isActive: item.isActive,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}
