import { RealtimeService } from '../realtime/realtime.service';
import { revokeSessionsOf } from '../doctor-access/pins.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  MoreThanOrEqual,
  Not,
  ObjectLiteral,
  Repository,
} from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import { isValidDate } from '../appointments/helpers/local-time';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from '../appointments/interfaces/appointment-status';
import { SALUD_PLUS } from '../appointment-imports/helpers/report-format';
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
import { UsualOfficeDto } from '../office-assignments/dto/office-move.dto';
import { moveMessage } from '../office-assignments/helpers/move-message';
import {
  Move,
  OnConflict,
  planUsual,
} from '../office-assignments/helpers/office-capacity';
import {
  capacityConflict,
  NO_END,
  OfficeAssignmentsService,
  toDoctor,
} from '../office-assignments/office-assignments.service';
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
  openOfDoctors,
  whyCannotMoveToUnused,
  whyDoctorCannotClose,
} from '../tickets/helpers/out-of-use';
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
  `${name} atiende por orden de llegada, así que no lleva profesionales asignados.`;
const hasAppointments = (name: string, service: string) =>
  `${name} tiene citas programadas en ${service}. Atiéndelas o cancélalas antes de cambiarle el servicio.`;
const patientsInRoom = (name: string, open: number) =>
  `${name} tiene ${open === 1 ? 'un paciente' : `${open} pacientes`} en la sala hoy. Termina de atender antes de cambiarle el servicio.`;
const INACTIVE = 'El profesional indicado no existe o está inactivo.';
const INVALID_DATE = 'Indica una fecha que exista, en formato AAAA-MM-DD.';
const NOT_PENDING =
  'Uno de los cambios temporales elegidos ya no está vigente o no es de este médico. Vuelve a abrir la ventana.';
const MOVED_MEANWHILE =
  'Otra persona acaba de mover a un médico. Vuelve a intentarlo.';

/** La cita entró con un archivo que no trae el servicio (SPEC-49). */
const followsTheDoctor = (a: Appointment): boolean => {
  const format = a.appointmentImport?.formatName;
  return (
    a.origin === AppointmentOrigin.IMPORT && !!format && format !== SALUD_PLUS
  );
};

/** Un médico mudado de consultorio habitual y cómo estaba antes, para auditarlo. */
interface Moved {
  professional: Professional;
  before: LegibleProfessional;
}

/** La ficha como la lee una persona (auditoría). */
interface LegibleProfessional {
  name: string;
  service: string | null;
  shift: string;
  fixedShift: boolean;
  office: string | null;
  fixedOffice: boolean;
  isActive: boolean;
}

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
    private readonly officeAssignments: OfficeAssignmentsService,
    private readonly realtime: RealtimeService,
  ) {}

  // --- Ficha ---

  /** Los inactivos solo para quien administra el catálogo de médicos. */
  async findAll(
    user: AuthenticatedUser,
    query: { serviceId?: string; all?: boolean; date?: string },
  ) {
    const businessId = requireBusiness(user);
    if (query.all) assertAnySection(user, 'professionals');
    if (query.date !== undefined && !isValidDate(query.date))
      throw new BadRequestException(INVALID_DATE);
    const professionals = await this.professionalRepository.findBy({
      businessId,
      ...(query.all ? {} : { isActive: true }),
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    });
    const sorted = sortByName(professionals).map(toPublicProfessional);
    if (!query.date) return sorted;
    return this.withDayOffice(businessId, sorted, query.date);
  }

  /** Dónde atiende cada uno ese día: el temporal vigente, o el habitual. */
  private async withDayOffice(
    businessId: string,
    professionals: ReturnType<typeof toPublicProfessional>[],
    date: string,
  ) {
    const [temporaries, offices] = await Promise.all([
      this.officeAssignments.ofDay(businessId, date),
      this.dataSource.manager.find(Office, {
        where: { businessId },
        select: { id: true, name: true },
      }),
    ]);
    const names = new Map(offices.map((o) => [o.id, o.name]));
    return professionals.map((p) => {
      const assignment = temporaries.get(p.id);
      const officeId = assignment?.officeId ?? p.officeId;
      return {
        ...p,
        dayOffice: officeId
          ? {
              id: officeId,
              name: names.get(officeId) ?? null,
              temporary: Boolean(assignment),
              until: assignment?.endDate ?? null,
            }
          : null,
      };
    });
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

    let appointmentsFollow = false;
    if (
      dto.serviceId !== undefined &&
      dto.serviceId !== professional.serviceId
    ) {
      const service = await this.servicesService.findInBusiness(
        businessId,
        dto.serviceId,
      );
      ensureByProfessional(service);
      appointmentsFollow = await this.ensureCanChangeService(
        professional,
        service,
      );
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
    let swaps: Move[] = [];
    if (changesOffice && nextOfficeId) {
      const office = await this.officesService.findInBusiness(
        businessId,
        nextOfficeId,
      );
      await this.ensureCanMoveToOffice(professional, office);
      // Un médico que queda inactivo no ocupa puerta: se guarda sin preguntar.
      if (dto.isActive ?? professional.isActive)
        swaps = await this.planOfficeMove(
          professional,
          nextOfficeId,
          dto.onConflict,
        );
    }
    professional.fixedOffice = fixedOfficeAfterEdit({
      current: professional.fixedOffice,
      requested: dto.fixedOffice,
      changesOffice,
      withoutOffice: !nextOfficeId,
    });
    professional.officeId = nextOfficeId;

    const deactivated = dto.isActive === false && professional.isActive;
    if (deactivated) await this.ensureCanBeDeactivated(professional);
    if (dto.isActive !== undefined) professional.isActive = dto.isActive;

    await this.save(professional, appointmentsFollow);

    await this.record(
      user,
      ip,
      EVENTS.PROFESIONAL_ACTUALIZADO,
      professional.name,
      { changes: changedFields(before, await this.legible(professional)) },
    );
    if (deactivated) await this.afterDeactivated(professional);
    for (const swap of swaps) {
      const moved = await this.moveUsual(swap, this.dataSource.manager);
      await this.recordMove(user, ip, moved);
    }
    return toPublicProfessional(professional);
  }

  // --- Consultorio habitual: el "definitivo" de Citas (SPEC-09) ---

  /**
   * Cambia el consultorio habitual de hoy en adelante, con el cupo decidido
   * DENTRO de una transacción serializable: dos cambios a la vez no dejan a
   * tres médicos con pacientes en la misma puerta.
   */
  async changeUsualOffice(
    user: AuthenticatedUser,
    id: string,
    dto: UsualOfficeDto,
    ip: string | null,
  ) {
    assertAnySection(user, 'professionals');
    const businessId = requireBusiness(user);
    await this.findInBusiness(businessId, id);
    const office = await this.officeAssignments.officeInUse(
      businessId,
      dto.officeId,
    );
    const today = await this.officeAssignments.today(businessId);
    const toCancel = [...new Set(dto.cancelTemporaries ?? [])];
    if (toCancel.length) {
      const pending = await this.officeAssignments.pendingOf(
        businessId,
        id,
        today,
      );
      const own = new Set(pending.map((a) => a.id));
      if (toCancel.some((a) => !own.has(a)))
        throw new BadRequestException(NOT_PENDING);
    }
    const patients = await this.officeAssignments.patientsBetween(
      businessId,
      today,
      NO_END,
    );

    const done = await this.dataSource
      .transaction('SERIALIZABLE', async (manager) => {
        const doctors = await this.officeAssignments.doctors(
          businessId,
          manager,
        );
        const self = doctors.find((d) => d.id === id);
        if (!self) throw new BadRequestException(INACTIVE);
        const plan = planUsual({
          professional: toDoctor(self),
          officeId: office.id,
          professionals: doctors.map(toDoctor),
          patients,
          onConflict: dto.onConflict,
        });
        if (plan.type === 'error') throw new BadRequestException(plan.message);
        if (plan.type === 'conflict') capacityConflict(plan.conflicts);
        const moved: Moved[] = [];
        for (const move of plan.moves)
          moved.push(await this.moveUsual(move, manager));
        const closed: Awaited<
          ReturnType<OfficeAssignmentsService['closeIn']>
        >[] = [];
        for (const assignmentId of toCancel)
          closed.push(
            await this.officeAssignments.closeIn(manager, {
              businessId,
              id: assignmentId,
              userId: user.id,
              today,
            }),
          );
        return { name: self.name, moved, closed };
      })
      .catch((error: unknown) => {
        if (isSerializationFailure(error))
          throw new ConflictException(MOVED_MEANWHILE);
        throw error;
      });

    for (const moved of done.moved) await this.recordMove(user, ip, moved);
    await this.realtime.professionalsMoved(
      done.moved[0]?.professional.businessId ?? '',
      done.moved.map((m) => m.professional.id),
      true,
    );
    const cancelled = done.closed.filter((c) => c.change !== 'none');
    for (const c of cancelled)
      await this.officeAssignments.recordClosed(
        user,
        ip,
        c,
        'cambio_definitivo',
      );
    return {
      cancelled: cancelled.length,
      message: moveMessage({
        professional: done.name,
        patients: patients[id] ?? 0,
        office: office.name,
        service: office.service?.name ?? null,
        period: 'usual',
        today,
        swappedWith: done.moved
          .filter((m) => m.professional.id !== id)
          .map((m) => m.professional.name),
      }),
    };
  }

  /**
   * Escribe el habitual nuevo por el mismo camino que la ficha: mudarse lo
   * deja con consultorio fijo (la carga no se lo devuelve).
   */
  private async moveUsual(move: Move, manager: EntityManager): Promise<Moved> {
    const professional = await manager.findOneByOrFail(Professional, {
      id: move.professionalId,
    });
    const before = await this.legible(professional);
    professional.fixedOffice = fixedOfficeAfterEdit({
      current: professional.fixedOffice,
      requested: undefined,
      changesOffice: professional.officeId !== move.officeId,
      withoutOffice: false,
    });
    professional.officeId = move.officeId;
    await manager.save(professional);
    return { professional, before };
  }

  /** Después de confirmar: el apunte nunca dice una mudanza que se deshizo. */
  private async recordMove(
    user: AuthenticatedUser,
    ip: string | null,
    { professional, before }: Moved,
  ) {
    const after = await this.legible(professional);
    await this.record(
      user,
      ip,
      EVENTS.PROFESIONAL_ACTUALIZADO,
      professional.name,
      { changes: changedFields(before, after), origin: 'office_move' },
    );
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
   * Citas programadas de hoy en adelante (SPEC-09), o pacientes sin cerrar hoy
   * hacia un servicio desactivado (SPEC-46).
   *
   * SPEC-49, regla 11: si todas entraron con un archivo que no dice el
   * servicio, llevan el de la ficha y se van con él (devuelve `true`). Si no,
   * el médico recién cargado no se podría configurar.
   */
  private async ensureCanChangeService(
    professional: Professional,
    next: Service,
  ): Promise<boolean> {
    await this.ensureInUse(professional, next.name, next.isActive);
    const today = await this.officeAssignments.today(professional.businessId);
    const pending = await this.dataSource.manager.find(Appointment, {
      where: {
        businessId: professional.businessId,
        professionalId: professional.id,
        status: AppointmentStatus.SCHEDULED,
        date: MoreThanOrEqual(today),
      },
      select: {
        id: true,
        origin: true,
        appointmentImport: { id: true, formatName: true },
      },
      relations: { appointmentImport: true },
    });
    if (!pending.length) return false;
    if (pending.every(followsTheDoctor)) {
      const open = await this.openToday(professional);
      if (open > 0)
        throw new BadRequestException(patientsInRoom(professional.name, open));
      return true;
    }
    const current = await this.dataSource.manager.findOneBy(Service, {
      id: professional.serviceId,
    });
    throw new BadRequestException(
      hasAppointments(professional.name, current?.name ?? 'su servicio'),
    );
  }

  /** Consultorio desactivado con pacientes sin cerrar hoy (SPEC-46). */
  private async ensureCanMoveToOffice(
    professional: Professional,
    office: Office,
  ): Promise<void> {
    await this.ensureInUse(professional, office.name, office.isActive);
  }

  private async ensureInUse(
    professional: Professional,
    destination: string,
    inUse: boolean,
  ): Promise<void> {
    if (inUse) return;
    const problem = whyCannotMoveToUnused({
      who: professional.name,
      destination,
      inUse,
      open: await this.openToday(professional),
    });
    if (problem) throw new BadRequestException(problem);
  }

  private openToday(professional: Professional): Promise<number> {
    return openOfDoctors(this.dataSource.manager, professional.businessId, [
      professional.id,
    ]);
  }

  /**
   * Cupo del consultorio al editar la ficha (SPEC-09): se PREVÉ antes de
   * guardar nada, con el médico como queda (activo y con su jornada nueva).
   * Devuelve a quién más hay que mudar si se eligió intercambiar.
   */
  private async planOfficeMove(
    professional: Professional,
    officeId: string,
    onConflict: OnConflict | undefined,
  ): Promise<Move[]> {
    const businessId = professional.businessId;
    await this.officeAssignments.officeInUse(businessId, officeId);
    const today = await this.officeAssignments.today(businessId);
    const [patients, doctors] = await Promise.all([
      this.officeAssignments.patientsBetween(businessId, today, NO_END),
      this.officeAssignments.doctors(businessId),
    ]);
    const self = toDoctor(professional);
    const plan = planUsual({
      professional: self,
      officeId,
      professionals: [
        ...doctors.filter((d) => d.id !== professional.id).map(toDoctor),
        self,
      ],
      patients,
      onConflict,
    });
    if (plan.type === 'error') throw new BadRequestException(plan.message);
    if (plan.type === 'conflict') capacityConflict(plan.conflicts);
    return plan.moves.filter((m) => m.professionalId !== professional.id);
  }

  /** Con pacientes sin cerrar hoy, nadie más podría llamarlos (SPEC-46). */
  private async ensureCanBeDeactivated(
    professional: Professional,
  ): Promise<void> {
    const problem = whyDoctorCannotClose(
      professional.name,
      await this.openToday(professional),
    );
    if (problem) throw new BadRequestException(problem);
  }

  /**
   * Desactivado, su sesión del consultorio se cierra en el acto (SPEC-14) y
   * con ella su canal en vivo (SPEC-18).
   */
  private async afterDeactivated(professional: Professional): Promise<void> {
    await revokeSessionsOf(this.dataSource.manager, professional.id);
    this.realtime.closeDoctorChannels(professional.id);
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

  /**
   * Si dos guardan a la vez y gana el índice único: el mismo mensaje.
   * `appointmentsFollow`: sus citas programadas pasan a su servicio (SPEC-49).
   */
  private async save(professional: Professional, appointmentsFollow = false) {
    const today =
      appointmentsFollow &&
      (await this.officeAssignments.today(professional.businessId));
    try {
      await this.dataSource.transaction(async (manager) => {
        await manager.save(professional);
        if (today)
          await manager.update(
            Appointment,
            {
              businessId: professional.businessId,
              professionalId: professional.id,
              status: AppointmentStatus.SCHEDULED,
              date: MoreThanOrEqual(today),
            },
            { serviceId: professional.serviceId },
          );
      });
    } catch (error) {
      if (isUniqueViolation(error, PROFESSIONAL_NAME_UNIQUE))
        throw new BadRequestException(nameTaken(professional.name));
      handleDBErrors(error, this.logger);
    }
  }

  /** La ficha como la lee una persona: nombres de servicio y consultorio, no ids. */
  private async legible(
    professional: Professional,
  ): Promise<LegibleProfessional> {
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

/** Otra transacción serializable tocó lo mismo (Postgres 40001). */
function isSerializationFailure(error: unknown): boolean {
  const e = error as { code?: string; driverError?: { code?: string } };
  return e?.code === '40001' || e?.driverError?.code === '40001';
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
