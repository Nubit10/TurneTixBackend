import { RealtimeService } from '../realtime/realtime.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Repository,
} from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import { whyOfficeOutOfUse } from '../appointments/helpers/attends';
import { isValidDate, todayIn } from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { Office } from '../offices/entities/office.entity';
import { OFFICE_NOT_FOUND } from '../offices/offices.service';
import { Professional } from '../professionals/entities/professional.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { TemporaryOfficeDto } from './dto/office-move.dto';
import { TemporaryOfficeAssignment } from './entities/temporary-office-assignment.entity';
import { moveMessage } from './helpers/move-message';
import {
  Doctor,
  OfficeConflict,
  PatientsByProfessional,
  planTemporary,
} from './helpers/office-capacity';
import {
  ALREADY_ENDED,
  assignmentOn,
  closingOf,
  officeIdOn,
  periodLabel,
  periodProblem,
} from './helpers/office-of-day';

export const ASSIGNMENT_NOT_FOUND = 'Esa asignación de consultorio no existe.';
const PROFESSIONAL_MISSING = 'El profesional indicado no existe.';
const PROFESSIONAL_INACTIVE =
  'El profesional indicado no existe o está inactivo.';
const INVALID_DATE = 'Indica una fecha que exista, en formato AAAA-MM-DD.';
export const CONFLICT_MESSAGE =
  'El consultorio elegido ya lo usa otro médico en esa jornada.';

/** Sin fin de plazo: cualquier temporal que aún no terminó. */
export const NO_END = '9999-12-31';

/** El 409 del cupo, en el formato de Nest con los ocupantes. */
export function capacityConflict(conflicts: OfficeConflict[]): never {
  throw new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    message: CONFLICT_MESSAGE,
    conflicts,
  });
}

export type ClosingChange = 'cancelled' | 'trimmed' | 'none';

/** Consultorio temporal y lo que necesitan el cupo y el consultorio del día (SPEC-09). */
@Injectable()
export class OfficeAssignmentsService {
  constructor(
    @InjectRepository(TemporaryOfficeAssignment)
    private readonly assignmentRepository: Repository<TemporaryOfficeAssignment>,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
  ) {}

  private get manager(): EntityManager {
    return this.assignmentRepository.manager;
  }

  // --- Lo que usan citas y profesionales ---

  async today(businessId: string): Promise<string> {
    const business = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    return todayIn(business.timeZone);
  }

  /** Las no canceladas que tocan algún día del rango, inclusive. */
  between(
    businessId: string,
    from: string,
    to: string,
    manager: EntityManager = this.manager,
  ): Promise<TemporaryOfficeAssignment[]> {
    return manager.find(TemporaryOfficeAssignment, {
      where: {
        businessId,
        cancelledAt: IsNull(),
        startDate: LessThanOrEqual(to),
        endDate: MoreThanOrEqual(from),
      },
    });
  }

  /** La asignación que manda ese día para cada médico que tiene una. */
  async ofDay(
    businessId: string,
    date: string,
  ): Promise<Map<string, TemporaryOfficeAssignment>> {
    const assignments = await this.between(businessId, date, date);
    const result = new Map<string, TemporaryOfficeAssignment>();
    for (const a of assignments) {
      const valid = assignmentOn(assignments, a.professionalId, date);
      if (valid) result.set(a.professionalId, valid);
    }
    return result;
  }

  /** Citas no canceladas de cada médico entre dos días, inclusive. */
  async patientsBetween(
    businessId: string,
    from: string,
    to: string,
    manager: EntityManager = this.manager,
  ): Promise<PatientsByProfessional> {
    const rows = await manager
      .createQueryBuilder(Appointment, 'a')
      .select('a.professionalId', 'professionalId')
      .addSelect('COUNT(*)::int', 'count')
      .where('a.businessId = :businessId', { businessId })
      .andWhere('a.status <> :cancelled', {
        cancelled: AppointmentStatus.CANCELLED,
      })
      .andWhere('a.date BETWEEN :from AND :to', { from, to })
      .groupBy('a.professionalId')
      .getRawMany<{ professionalId: string; count: number }>();
    return Object.fromEntries(rows.map((r) => [r.professionalId, r.count]));
  }

  /** Los médicos activos, como los lee el cupo. */
  async doctors(
    businessId: string,
    manager: EntityManager = this.manager,
  ): Promise<Professional[]> {
    return manager.find(Professional, {
      where: { businessId, isActive: true },
      order: { name: 'ASC' },
    });
  }

  /** El destino existe en el negocio (404) y está en uso (400). */
  async officeInUse(
    businessId: string,
    officeId: string,
    manager: EntityManager = this.manager,
  ): Promise<Office> {
    const office = await manager.findOne(Office, {
      where: { id: officeId, businessId },
      relations: { service: true },
    });
    if (!office) throw new NotFoundException(OFFICE_NOT_FOUND);
    const problem = whyOfficeOutOfUse(office);
    if (problem) throw new BadRequestException(problem);
    return office;
  }

  /**
   * Cancela o recorta. La escritura repite la condición leída (sin cancelar,
   * mismo `endDate`): de dos a la vez solo una cambia algo.
   */
  async closeIn(
    manager: EntityManager,
    request: { businessId: string; id: string; userId: string; today: string },
  ): Promise<{ assignment: TemporaryOfficeAssignment; change: ClosingChange }> {
    const row = await manager.findOneBy(TemporaryOfficeAssignment, {
      id: request.id,
      businessId: request.businessId,
    });
    if (!row) throw new NotFoundException(ASSIGNMENT_NOT_FOUND);
    const closing = closingOf(row, request.today);
    if (!closing) throw new BadRequestException(ALREADY_ENDED);
    if (closing.type === 'none') return { assignment: row, change: 'none' };
    const data =
      closing.type === 'cancel'
        ? { cancelledAt: new Date(), cancelledBy: request.userId }
        : { endDate: closing.endDate };
    const result = await manager.update(
      TemporaryOfficeAssignment,
      { id: row.id, cancelledAt: IsNull(), endDate: row.endDate },
      data,
    );
    const now = await manager.findOneByOrFail(TemporaryOfficeAssignment, {
      id: row.id,
    });
    const change: ClosingChange = !result.affected
      ? 'none'
      : closing.type === 'cancel'
        ? 'cancelled'
        : 'trimmed';
    return { assignment: now, change };
  }

  /** Los temporales del médico de hoy en adelante, sin cancelar. */
  pendingOf(
    businessId: string,
    professionalId: string,
    today: string,
    manager: EntityManager = this.manager,
  ) {
    return manager.find(TemporaryOfficeAssignment, {
      where: {
        businessId,
        professionalId,
        cancelledAt: IsNull(),
        endDate: MoreThanOrEqual(today),
      },
      order: { startDate: 'ASC' },
    });
  }

  recordClosed(
    user: AuthenticatedUser,
    ip: string | null,
    closed: { assignment: TemporaryOfficeAssignment; change: ClosingChange },
    reason?: string,
  ) {
    const { assignment, change } = closed;
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONSULTORIO_TEMPORAL_CANCELADO,
      success: true,
      identifier: assignment.professionalId,
      detail: {
        assignmentId: assignment.id,
        from: assignment.officeId,
        startDate: assignment.startDate,
        endDate: assignment.endDate,
        change,
        ...(reason ? { reason } : {}),
      },
    });
  }

  // --- Rutas ---

  /** Los vigentes ese día, para las tarjetas de Citas. */
  async findAll(user: AuthenticatedUser, date?: string) {
    assertAnySection(user, 'appointments', 'agenda');
    const businessId = requireBusiness(user);
    const today = await this.today(businessId);
    const day = date ?? today;
    if (!isValidDate(day)) throw new BadRequestException(INVALID_DATE);
    const assignments = await this.manager.find(TemporaryOfficeAssignment, {
      where: {
        businessId,
        cancelledAt: IsNull(),
        startDate: LessThanOrEqual(day),
        endDate: MoreThanOrEqual(day),
      },
      relations: { professional: true, office: true },
      order: { createdAt: 'DESC' },
    });
    return assignments.map((a) => ({
      ...toPublicAssignment(a),
      professional: a.professional?.name ?? null,
      office: a.office?.name ?? null,
      label: periodLabel(a, day, today),
    }));
  }

  async createTemporary(
    user: AuthenticatedUser,
    professionalId: string,
    dto: TemporaryOfficeDto,
    ip: string | null,
  ) {
    assertAnySection(user, 'appointments', 'agenda');
    const businessId = requireBusiness(user);
    if (!isValidDate(dto.from) || !isValidDate(dto.to))
      throw new BadRequestException(INVALID_DATE);
    const today = await this.today(businessId);
    const problem = periodProblem({ from: dto.from, to: dto.to, today });
    if (problem) throw new BadRequestException(problem);

    const professional = await this.manager.findOneBy(Professional, {
      id: professionalId,
      businessId,
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_MISSING);
    if (!professional.isActive)
      throw new BadRequestException(PROFESSIONAL_INACTIVE);
    const office = await this.officeInUse(businessId, dto.officeId);

    const outcome = await this.manager.transaction(async (manager) => {
      const [professionals, assignments, patients] = await Promise.all([
        this.doctors(businessId, manager),
        this.between(businessId, dto.from, dto.to, manager),
        this.patientsBetween(businessId, dto.from, dto.to, manager),
      ]);
      const plan = planTemporary({
        professional: toDoctor(professional),
        officeId: office.id,
        from: dto.from,
        to: dto.to,
        professionals: professionals.map(toDoctor),
        assignments,
        patients,
        onConflict: dto.onConflict,
      });
      if (plan.type === 'error') throw new BadRequestException(plan.message);
      if (plan.type === 'conflict') capacityConflict(plan.conflicts);

      const before = new Map(
        professionals.map((p) => [p.id, officeIdOn(p, assignments, dto.from)]),
      );
      const created = await manager.save(
        TemporaryOfficeAssignment,
        plan.moves.map((move) =>
          manager.create(TemporaryOfficeAssignment, {
            businessId,
            professionalId: move.professionalId,
            officeId: move.officeId,
            startDate: dto.from,
            endDate: dto.to,
            reason: dto.reason ?? null,
            createdBy: user.id,
          }),
        ),
      );
      const names = new Map(professionals.map((p) => [p.id, p.name]));
      return { created, before, names, patients };
    });

    for (const a of outcome.created)
      await this.securityEvents.record({
        ...signatureOf(user, ip),
        type: EVENTS.CONSULTORIO_TEMPORAL_ASIGNADO,
        success: true,
        identifier: a.professionalId,
        detail: {
          assignmentId: a.id,
          from: outcome.before.get(a.professionalId) ?? null,
          to: a.officeId,
          startDate: a.startDate,
          endDate: a.endDate,
          reason: a.reason,
        },
      });

    await this.realtime.professionalsMoved(
      professional.businessId,
      outcome.created.map((a) => a.professionalId),
      false,
    );
    const swapped = outcome.created
      .filter((a) => a.professionalId !== professional.id)
      .map((a) => outcome.names.get(a.professionalId) ?? '');
    return {
      assignments: outcome.created.map(toPublicAssignment),
      message: moveMessage({
        professional: professional.name,
        patients: outcome.patients[professional.id] ?? 0,
        office: office.name,
        service: office.service?.name ?? null,
        period: { from: dto.from, to: dto.to },
        today,
        swappedWith: swapped,
      }),
    };
  }

  async cancel(user: AuthenticatedUser, id: string, ip: string | null) {
    assertAnySection(user, 'appointments', 'agenda');
    const businessId = requireBusiness(user);
    const today = await this.today(businessId);
    const closed = await this.manager.transaction((manager) =>
      this.closeIn(manager, { businessId, id, userId: user.id, today }),
    );
    if (closed.change !== 'none') {
      await this.recordClosed(user, ip, closed);
      await this.realtime.professionalsMoved(
        businessId,
        [closed.assignment.professionalId],
        false,
      );
    }
    return {
      assignment: toPublicAssignment(closed.assignment),
      change: closed.change,
    };
  }

  /** Para la ventana del definitivo: cuáles se pueden cancelar con él. */
  async pending(user: AuthenticatedUser, professionalId: string) {
    assertAnySection(user, 'professionals');
    const businessId = requireBusiness(user);
    const exists = await this.manager.existsBy(Professional, {
      id: professionalId,
      businessId,
    });
    if (!exists) throw new NotFoundException(PROFESSIONAL_MISSING);
    const today = await this.today(businessId);
    const pending = await this.manager.find(TemporaryOfficeAssignment, {
      where: {
        businessId,
        professionalId,
        cancelledAt: IsNull(),
        endDate: MoreThanOrEqual(today),
      },
      relations: { office: true },
      order: { startDate: 'ASC' },
    });
    return {
      temporaries: pending.map((a) => ({
        ...toPublicAssignment(a),
        office: a.office?.name ?? null,
        current: a.startDate <= today,
      })),
    };
  }
}

export function toDoctor(p: Professional): Doctor {
  return { id: p.id, name: p.name, shift: p.shift, officeId: p.officeId };
}

export function toPublicAssignment(a: TemporaryOfficeAssignment) {
  return {
    id: a.id,
    professionalId: a.professionalId,
    officeId: a.officeId,
    startDate: a.startDate,
    endDate: a.endDate,
    reason: a.reason,
    createdBy: a.createdBy,
    createdAt: a.createdAt,
    cancelledAt: a.cancelledAt,
    cancelledBy: a.cancelledBy,
  };
}
