import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { timingSafeEqual } from 'node:crypto';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { Office } from '../offices/entities/office.entity';
import { Professional } from '../professionals/entities/professional.entity';
import { ProfessionalProgram } from '../professionals/entities/professional-program.entity';
import { ProfessionalSpecialty } from '../professionals/entities/professional-specialty.entity';
import { Program } from '../programs/entities/program.entity';
import { RealtimeService } from '../realtime/realtime.service';
import { Screen } from '../screens/entities/screen.entity';
import { ScreenPin } from '../screens/entities/screen-pin.entity';
import { drawScreenPin, screenPinInput } from '../screens/helpers/screen-pin';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import { Service } from '../services/entities/service.entity';
import { Specialty } from '../specialties/entities/specialty.entity';
import {
  CreateScreenGroupDto,
  PutPresentationDto,
  UpdateScreenGroupDto,
} from './dto/screen-group.dto';
import { ScreenGroupProgram } from './entities/screen-group-program.entity';
import { ScreenGroupService } from './entities/screen-group-service.entity';
import { ScreenGroupSpecialty } from './entities/screen-group-specialty.entity';
import {
  SCREEN_GROUP_NAME_UNIQUE,
  ScreenGroup,
} from './entities/screen-group.entity';
import { ScreenPinCession } from './entities/screen-pin-cession.entity';
import {
  checkCoverage,
  type Coverage,
  groupNameKey,
  repeatedGroupName,
  uncoveredDoctors,
} from './helpers/coverage';
import { coverageOf } from './helpers/coverage-rows';
import { currentByDoctor, currentIds } from './helpers/current-items';
import {
  cleanPresentation,
  presentationProblem,
  storedPresentation,
} from './helpers/presentation';
import { ScreenGroupFilterService } from './screen-group-filter.service';

export const GROUP_NOT_FOUND = 'El grupo de televisores indicado no existe.';
export const GROUP_INACTIVE = 'Ese grupo de televisores está desactivado.';
export const GROUP_HAS_SCREENS =
  'Este grupo tiene televisores. Mueve o desvincula sus televisores primero.';
export const ONE_CHANGE =
  'Indica un solo cambio: el nombre, la cobertura o si está activo.';
export const NO_FREE_PIN = 'No se encontró un PIN libre. Vuelve a intentarlo.';
export const NO_GENERAL_PIN =
  'No hay un PIN general vigente para pasar a este grupo.';
export const GENERAL_PIN_CEDED =
  'Ese PIN general ya pasó a un grupo. Crea un PIN general nuevo si lo necesitas.';
export const GENERAL_PIN_UNREADABLE =
  'El PIN general no tiene una copia legible. Crea uno nuevo y vuelve a intentarlo.';

const DRAW_ATTEMPTS = 200;

const COVERAGE_RELATIONS = {
  services: true,
  programs: { program: true },
  specialties: { specialty: true },
} as const;

const sameText = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Los GRUPOS DE TV del negocio (SPEC-21): el panel del administrador y lo que
 * piden los televisores (su PIN, su grupo). El negocio sale siempre del token.
 */
@Injectable()
export class ScreenGroupsService {
  private readonly logger = new Logger(ScreenGroupsService.name);

  constructor(
    @InjectRepository(ScreenGroup)
    private readonly groupRepository: Repository<ScreenGroup>,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
    private readonly filter: ScreenGroupFilterService,
  ) {}

  // --- El panel ---

  async list(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const [groups, screens] = await Promise.all([
      this.groupRepository.find({
        where: { businessId },
        relations: COVERAGE_RELATIONS,
      }),
      this.screensByGroup(businessId),
    ]);
    return {
      groups: groups
        .map((g) => this.toPublic(g, screens.get(g.id) ?? 0))
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    };
  }

  /** Crear no avisa a nadie: un grupo nuevo aún no tiene televisores. */
  async create(
    user: AuthenticatedUser,
    dto: CreateScreenGroupDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    await this.ensureNameFree(businessId, dto.name);
    const coverage = await this.validCoverage(businessId, dto.coverage);
    const pin = await this.drawFreePin(businessId);
    let id: string;
    try {
      id = await this.dataSource.transaction(async (m) => {
        const group = await m.save(
          m.create(ScreenGroup, {
            businessId,
            name: dto.name,
            nameKey: groupNameKey(dto.name),
            pinHash: this.pinHash(businessId, pin),
            pinEncrypted: this.secrets.encrypt(pin),
            isActive: true,
            presentation: null,
            createdBy: user.id,
          }),
        );
        await this.writeCoverage(m, group.id, coverage);
        return group.id;
      });
    } catch (error) {
      this.dbError(error, dto.name);
    }
    const group = await this.publicOf(businessId, id);
    await this.record(user, ip, EVENTS.GRUPO_TV_CREADO, group.name, {
      grupoId: id,
    });
    return { group, pin };
  }

  /** Un solo cambio por petición (regla 4). */
  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateScreenGroupDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const changes = (['name', 'coverage', 'isActive'] as const).filter(
      (k) => dto[k] !== undefined,
    );
    if (changes.length !== 1) throw new BadRequestException(ONE_CHANGE);
    const group = await this.groupOf(businessId, id);
    let what: string;

    if (dto.name !== undefined) {
      await this.ensureNameFree(businessId, dto.name, id);
      try {
        await this.groupRepository.update(
          { id, businessId },
          { name: dto.name, nameKey: groupNameKey(dto.name) },
        );
      } catch (error) {
        this.dbError(error, dto.name);
      }
      what = 'nombre';
    } else if (dto.coverage !== undefined) {
      const coverage = await this.validCoverage(businessId, dto.coverage);
      await this.dataSource.transaction((m) =>
        this.writeCoverage(m, id, coverage),
      );
      what = 'cobertura';
    } else {
      await this.setActive(businessId, id, dto.isActive === true);
      what = dto.isActive ? 'activado' : 'desactivado';
    }

    const updated = await this.publicOf(businessId, id);
    // Solo cambia una sala si el grupo tiene televisores.
    if (what === 'cobertura' && updated.screens > 0)
      this.realtime.publish(businessId, { type: 'board.changed' });
    await this.record(user, ip, EVENTS.GRUPO_TV_ACTUALIZADO, updated.name, {
      grupoId: id,
      cambio: what,
      ...(what === 'nombre' ? { antes: group.name } : {}),
    });
    return { group: updated };
  }

  /** PIN nuevo: los televisores ya en el grupo siguen; el viejo ya no vincula. */
  async newPin(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const group = await this.groupOf(businessId, id);
    if (!group.isActive) throw new BadRequestException(GROUP_INACTIVE);
    const pin = await this.drawFreePin(businessId);
    await this.groupRepository.update(
      { id, businessId },
      {
        pinHash: this.pinHash(businessId, pin),
        pinEncrypted: this.secrets.encrypt(pin),
      },
    );
    await this.record(user, ip, EVENTS.GRUPO_TV_PIN_CAMBIADO, group.name, {
      grupoId: id,
    });
    return { group: await this.publicOf(businessId, id), pin };
  }

  /** D1: el PIN general vigente pasa a ser el de este grupo (regla 19). */
  async cedeGeneralPin(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const group = await this.groupOf(businessId, id);
    if (!group.isActive) throw new BadRequestException(GROUP_INACTIVE);
    const general = await this.dataSource.manager.findOne(ScreenPin, {
      where: { businessId, cancelledAt: IsNull() },
    });
    if (!general) throw new BadRequestException(NO_GENERAL_PIN);
    const pin = this.secrets.decrypt(general.pinEncrypted);
    if (!pin) throw new BadRequestException(GENERAL_PIN_UNREADABLE);
    await this.dataSource.transaction(async (m) => {
      if (await m.existsBy(ScreenPinCession, { pinId: general.id }))
        throw new BadRequestException(GENERAL_PIN_CEDED);
      await m.update(
        ScreenGroup,
        { id, businessId },
        { pinHash: general.pinHash, pinEncrypted: general.pinEncrypted },
      );
      await m.insert(ScreenPinCession, {
        pinId: general.id,
        groupId: id,
        cededBy: user.id,
      });
    });
    await this.record(
      user,
      ip,
      EVENTS.GRUPO_TV_PIN_GENERAL_CEDIDO,
      group.name,
      { grupoId: id },
    );
    return { group: await this.publicOf(businessId, id), pin };
  }

  async presentation(user: AuthenticatedUser, id: string) {
    const group = await this.groupOf(requireBusiness(user), id);
    return { presentation: storedPresentation(group.presentation) };
  }

  /** La cambia (null = la general) y avisa para que la tomen ya (regla 14). */
  async putPresentation(
    user: AuthenticatedUser,
    id: string,
    dto: PutPresentationDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const group = await this.groupOf(businessId, id);
    const wanted = cleanPresentation(dto.presentation);
    if (wanted) {
      const offices = await this.dataSource.manager.find(Office, {
        where: { businessId },
        select: { id: true },
      });
      const problem = presentationProblem(
        wanted,
        new Set(offices.map((o) => o.id)),
      );
      if (problem) throw new BadRequestException(problem);
    }
    await this.groupRepository.update(
      { id, businessId },
      { presentation: wanted },
    );
    this.realtime.publish(businessId, { type: 'board.changed' });
    await this.record(user, ip, EVENTS.GRUPO_TV_ACTUALIZADO, group.name, {
      grupoId: id,
      cambio: 'columna servicio',
      muestra: wanted?.show ?? 'general',
      excepciones: Object.keys(wanted?.showByOffice ?? {}).length,
    });
    return { presentation: wanted };
  }

  /** Regla 18: los médicos activos que no salen en ningún grupo con televisores. */
  async uncovered(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const [groups, screens] = await Promise.all([
      this.groupRepository.find({
        where: { businessId, isActive: true },
        relations: COVERAGE_RELATIONS,
      }),
      this.screensByGroup(businessId),
    ]);
    const withScreens = groups.filter((g) => (screens.get(g.id) ?? 0) > 0);
    if (withScreens.length === 0) return { applies: false, professionals: [] };
    const m = this.dataSource.manager;
    const [doctors, programs, specialties] = await Promise.all([
      m.find(Professional, {
        where: { businessId, isActive: true },
        select: { id: true, name: true, serviceId: true },
        order: { name: 'ASC' },
      }),
      m.find(ProfessionalProgram, {
        where: { professional: { businessId } },
        relations: { professional: true, program: true },
      }),
      m.find(ProfessionalSpecialty, {
        where: { professional: { businessId } },
        relations: { professional: true, specialty: true },
      }),
    ]);
    const current = currentIds(
      currentByDoctor(
        programs.map((r) => ({ doctor: r.professional, item: r.program })),
      ),
      currentByDoctor(
        specialties.map((r) => ({ doctor: r.professional, item: r.specialty })),
      ),
    );
    const out = uncoveredDoctors(withScreens.map(coverageOf), doctors, current);
    return {
      applies: true,
      professionals: out.map(({ id, name, serviceId }) => ({
        id,
        name,
        serviceId,
      })),
    };
  }

  // --- Lo que piden los televisores (SPEC-20/21) ---

  /** Las huellas de los PIN de todos los grupos del negocio (activos o no). */
  async groupPinHashes(businessId: string): Promise<string[]> {
    const groups = await this.groupRepository.find({
      where: { businessId },
      select: { id: true, pinHash: true },
    });
    return groups.map((g) => g.pinHash);
  }

  /**
   * El grupo ACTIVO cuyo PIN tiene esa huella, o null. Compara contra todos
   * sin cortar al acertar: el tiempo no dice si era de un grupo.
   */
  async activeGroupOfPin(businessId: string, hash: string) {
    const groups = await this.groupRepository.find({
      where: { businessId, isActive: true },
      select: { id: true, name: true, pinHash: true },
    });
    return groups.reduce<{ id: string; name: string } | null>(
      (found, g) =>
        sameText(g.pinHash, hash) ? { id: g.id, name: g.name } : found,
      null,
    );
  }

  /** Si ese PIN general ya pasó a un grupo: a cuál y si aún lo usa (regla 20). */
  async cessionOf(pin: ScreenPin) {
    const cession = await this.dataSource.manager.findOne(ScreenPinCession, {
      where: { pinId: pin.id },
      relations: { group: true },
    });
    if (!cession?.group) return null;
    return {
      cededTo: cession.group.name,
      cededInUse: sameText(cession.group.pinHash, pin.pinHash),
    };
  }

  /**
   * El grupo al que se puede mover un televisor: del negocio (404) y activo
   * (400). Dentro de la transacción, con el grupo bloqueado para leer: así no
   * se desactiva a la vez (regla 5).
   */
  async lockActiveGroup(m: EntityManager, businessId: string, groupId: string) {
    const group = await m.findOne(ScreenGroup, {
      where: { id: groupId, businessId },
      select: { id: true, name: true, isActive: true },
      lock: { mode: 'pessimistic_read' },
    });
    if (!group) throw new NotFoundException(GROUP_NOT_FOUND);
    if (!group.isActive) throw new BadRequestException(GROUP_INACTIVE);
    return group;
  }

  pinHash(businessId: string, pin: string) {
    return this.secrets.fingerprint(screenPinInput(businessId, pin));
  }

  /** Un PIN que no repite el de otro grupo del negocio ni el general (regla 7). */
  async drawFreePin(businessId: string, alsoTaken: string[] = []) {
    const general = await this.dataSource.manager.findOne(ScreenPin, {
      where: { businessId, cancelledAt: IsNull() },
      select: { id: true, pinHash: true },
    });
    const taken = new Set([
      ...(await this.groupPinHashes(businessId)),
      ...alsoTaken,
      ...(general ? [general.pinHash] : []),
    ]);
    for (let i = 0; i < DRAW_ATTEMPTS; i += 1) {
      const pin = drawScreenPin();
      if (!taken.has(this.pinHash(businessId, pin))) return pin;
    }
    throw new BadRequestException(NO_FREE_PIN);
  }

  // --- Por dentro ---

  private async groupOf(businessId: string, id: string) {
    const group = await this.groupRepository.findOneBy({ id, businessId });
    if (!group) throw new NotFoundException(GROUP_NOT_FOUND);
    return group;
  }

  private async publicOf(businessId: string, id: string) {
    const [group, screens] = await Promise.all([
      this.groupRepository.findOneOrFail({
        where: { id, businessId },
        relations: COVERAGE_RELATIONS,
      }),
      this.screensByGroup(businessId),
    ]);
    return this.toPublic(group, screens.get(id) ?? 0);
  }

  private toPublic(group: ScreenGroup, screens: number) {
    return {
      id: group.id,
      name: group.name,
      isActive: group.isActive,
      createdAt: group.createdAt.toISOString(),
      coverage: coverageOf(group),
      screens,
      pin: this.secrets.decrypt(group.pinEncrypted),
      presentation: storedPresentation(group.presentation),
    };
  }

  /** Televisores vinculados (no los desvinculados) por grupo. */
  private async screensByGroup(businessId: string) {
    const rows = await this.dataSource.manager
      .createQueryBuilder(Screen, 's')
      .select('s.groupId', 'groupId')
      .addSelect('COUNT(*)::int', 'count')
      .where('s.businessId = :businessId', { businessId })
      .andWhere('s.revokedAt IS NULL')
      .andWhere('s.groupId IS NOT NULL')
      .groupBy('s.groupId')
      .getRawMany<{ groupId: string; count: number }>();
    return new Map(rows.map((r) => [r.groupId, Number(r.count)]));
  }

  /** Desactivar solo sin televisores, con el grupo bloqueado (regla 5). */
  private async setActive(businessId: string, id: string, active: boolean) {
    await this.dataSource.transaction(async (m) => {
      await m.findOne(ScreenGroup, {
        where: { id, businessId },
        select: { id: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !active &&
        (await m.existsBy(Screen, {
          businessId,
          groupId: id,
          revokedAt: IsNull(),
        }))
      )
        throw new BadRequestException(GROUP_HAS_SCREENS);
      await m.update(ScreenGroup, { id, businessId }, { isActive: active });
    });
    // Un grupo desactivado ya no vincula: el filtro no cambia, pero se relee.
    this.filter.invalidate(businessId);
  }

  private async ensureNameFree(
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.groupRepository.existsBy({
      businessId,
      nameKey: groupNameKey(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(repeatedGroupName(name));
  }

  /** Regla 2: cada servicio, programa y especialidad existe y es del negocio. */
  private async validCoverage(
    businessId: string,
    requested: CreateScreenGroupDto['coverage'],
  ): Promise<Coverage[]> {
    const wanted = requested.map((c) => ({
      serviceId: c.serviceId,
      all: c.all,
      generalConsultation: c.generalConsultation,
      programIds: c.programIds,
      specialtyIds: c.specialtyIds ?? [],
    }));
    const programIds = [...new Set(wanted.flatMap((c) => c.programIds))];
    const specialtyIds = [...new Set(wanted.flatMap((c) => c.specialtyIds))];
    const m = this.dataSource.manager;
    const [services, programs, specialties] = await Promise.all([
      m.find(Service, {
        where: { businessId, id: In(wanted.map((c) => c.serviceId)) },
        select: { id: true },
      }),
      programIds.length
        ? m.find<Program>(Program, {
            where: { businessId, id: In(programIds) },
            select: { id: true, serviceId: true },
          })
        : ([] as Program[]),
      specialtyIds.length
        ? m.find<Specialty>(Specialty, {
            where: { businessId, id: In(specialtyIds) },
            select: { id: true, serviceId: true },
          })
        : ([] as Specialty[]),
    ]);
    const check = checkCoverage(wanted, {
      services: new Set(services.map((s) => s.id)),
      programs: new Map(programs.map((p) => [p.id, p.serviceId])),
      specialties: new Map(specialties.map((s) => [s.id, s.serviceId])),
    });
    if ('problem' in check) throw new BadRequestException(check.problem);
    return check.coverage;
  }

  /** Reemplaza la cobertura entera (regla 3): dentro de la transacción de quien llama. */
  private async writeCoverage(
    m: EntityManager,
    groupId: string,
    coverage: Coverage[],
  ) {
    await m.delete(ScreenGroupService, { groupId });
    await m.delete(ScreenGroupProgram, { groupId });
    await m.delete(ScreenGroupSpecialty, { groupId });
    await m.insert(
      ScreenGroupService,
      coverage.map((c) => ({
        groupId,
        serviceId: c.serviceId,
        all: c.all,
        generalConsultation: c.generalConsultation,
      })),
    );
    const programs = coverage.flatMap((c) =>
      c.programIds.map((programId) => ({ groupId, programId })),
    );
    if (programs.length) await m.insert(ScreenGroupProgram, programs);
    const specialties = coverage.flatMap((c) =>
      c.specialtyIds.map((specialtyId) => ({ groupId, specialtyId })),
    );
    if (specialties.length) await m.insert(ScreenGroupSpecialty, specialties);
  }

  private dbError(error: unknown, name: string): never {
    const db = error as { code?: string; constraint?: string };
    if (db?.code === '23505' && db.constraint === SCREEN_GROUP_NAME_UNIQUE)
      throw new BadRequestException(repeatedGroupName(name));
    if (error instanceof BadRequestException) throw error;
    handleDBErrors(error, this.logger);
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    type: SecurityEventType,
    identifier: string,
    detail: Record<string, unknown>,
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
