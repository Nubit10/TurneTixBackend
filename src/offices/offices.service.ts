import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { RealtimeService } from '../realtime/realtime.service';
import { Room } from '../rooms/entities/room.entity';
import { screensShowing } from '../screens/helpers/screens-of-rooms';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { normalizedName } from '../common/helpers/normalized-name';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { Service } from '../services/entities/service.entity';
import { ServicesService } from '../services/services.service';
import { PlanLimitsService } from '../plan-limits/plan-limits.service';
import {
  type CatalogOfficeDto,
  CHOOSE_WAITING_ROOM,
} from './dto/create-office.dto';
import { ListOfficesDto } from './dto/list-offices.dto';
import { UpdateOfficeDto } from './dto/update-office.dto';
import { Office, OFFICE_NAME_UNIQUE } from './entities/office.entity';
import { officeLabel, officeOnScreen } from './helpers/office-number';
import {
  peopleInOffice,
  whyCannotMoveToUnused,
  whyOfficeCannotClose,
} from '../tickets/helpers/out-of-use';

export const OFFICE_NOT_FOUND = 'El consultorio indicado no existe.';
const ROOM_NOT_FOUND = 'La sala indicada no existe.';
// SPEC-46: una ventanilla se maneja solo en Admisiones (`/desks`).
const IS_A_DESK = 'Es una ventanilla: se cambia en Ventanillas.';
const DESKS_ELSEWHERE =
  'Las ventanillas del servicio de admisiones se crean en Ventanillas. Elige otro servicio.';
const nameTaken = (name: string) =>
  `Ya existe "${name}". El paciente solo tiene ese nombre para saber por qué puerta entrar, así que no puede haber dos iguales.`;

/** Lo que cambia cómo lo ve el paciente. */
const SHOWN_FIELDS = [
  'name',
  'screenName',
  'number',
  'serviceId',
  'isActive',
] as const;

/** Consultorios y ventanillas del negocio (SPEC-04). */
@Injectable()
export class OfficesService {
  private readonly logger = new Logger(OfficesService.name);

  constructor(
    @InjectRepository(Office)
    private readonly officeRepository: Repository<Office>,
    private readonly servicesService: ServicesService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  async findAll(user: AuthenticatedUser, query: ListOfficesDto) {
    const businessId = requireBusiness(user);
    if (query.all) assertAnySection(user, 'offices', 'professionals');

    const active = query.all ? {} : { isActive: true };
    // Un consultorio sin servicio vale para cualquiera: entra también al filtrar.
    const where = query.serviceId
      ? [
          { businessId, ...active, serviceId: query.serviceId },
          { businessId, ...active, serviceId: IsNull() },
        ]
      : { businessId, ...active };
    const offices = await this.officeRepository.find({
      where,
      relations: { service: true, room: true },
      order: { name: 'ASC' },
    });
    return offices.map((o) =>
      toPublicOffice(o, !!o.service?.isAdmissions && !!o.roomId),
    );
  }

  async findOne(user: AuthenticatedUser, id: string) {
    const office = await this.findInBusiness(requireBusiness(user), id);
    return toPublicOffice(office, await this.isDesk(office));
  }

  async create(
    user: AuthenticatedUser,
    dto: CatalogOfficeDto & { roomId: string | null },
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    await this.planLimits.assertCanCreate(businessId, 'consultorios');
    const service = dto.serviceId
      ? await this.servicesService.findInBusiness(businessId, dto.serviceId)
      : null;
    if (service?.isAdmissions) throw new BadRequestException(DESKS_ELSEWHERE);
    const room = dto.roomId ? await this.roomOf(businessId, dto.roomId) : null;
    await this.ensureNameFree(businessId, dto.name);

    const office = this.officeRepository.create({
      businessId,
      name: dto.name,
      serviceId: dto.serviceId ?? null,
      isActive: dto.isActive ?? true,
      number: dto.number ?? null,
      screenName: dto.screenName ?? null,
      roomId: room?.id ?? null,
    });
    await this.save(office);
    office.room = room;
    await this.announceRooms(businessId, [office.roomId]);

    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.MODULO_CREADO,
      success: true,
      identifier: office.name,
      detail: { salaId: office.roomId },
    });
    return toPublicOffice(office, false);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateOfficeDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const office = await this.findInBusiness(businessId, id);
    const inAdmissions = await this.inAdmissions(office);
    const before = toPublicOffice(office, inAdmissions && !!office.roomId);
    if (before.isDesk) {
      if (changesSomething(before, dto))
        throw new BadRequestException(IS_A_DESK);
      return before;
    }

    if (dto.serviceId && dto.serviceId !== office.serviceId) {
      const service = await this.servicesService.findInBusiness(
        businessId,
        dto.serviceId,
      );
      if (service.isAdmissions) throw new BadRequestException(DESKS_ELSEWHERE);
      await this.ensureCanMoveTo(office, service);
    }
    const staysInAdmissions =
      inAdmissions &&
      (dto.serviceId === undefined || dto.serviceId === office.serviceId);
    if (dto.roomId !== undefined && dto.roomId !== office.roomId) {
      if (dto.roomId === null)
        throw new BadRequestException(CHOOSE_WAITING_ROOM);
      // Con sala, uno del servicio de admisiones sería una ventanilla.
      if (staysInAdmissions) throw new BadRequestException(DESKS_ELSEWHERE);
      office.room = await this.roomOf(businessId, dto.roomId);
      office.roomId = office.room.id;
    }
    if (dto.name !== undefined) {
      await this.ensureNameFree(businessId, dto.name, id);
      office.name = dto.name;
    }
    if (dto.serviceId !== undefined) office.serviceId = dto.serviceId || null;
    // El número a mano: null lo quita y vuelve a mandar el del nombre.
    if (dto.number !== undefined) office.number = dto.number;
    if (dto.screenName !== undefined) office.screenName = dto.screenName;
    if (dto.isActive === false && office.isActive)
      await this.ensureCanBeDeactivated(office);
    if (dto.isActive !== undefined) office.isActive = dto.isActive;

    await this.save(office);

    const after = toPublicOffice(office, false);
    // SPEC-43: los televisores lo repintan sin recargar.
    if (SHOWN_FIELDS.some((f) => before[f] !== after[f]))
      this.realtime.publish(businessId, { type: 'board.changed' });
    if (before.roomId !== after.roomId)
      await this.announceRooms(businessId, [before.roomId, after.roomId]);
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.MODULO_ACTUALIZADO,
      success: true,
      identifier: office.name,
      detail: {
        changes: changedFields(withRoomName(before), withRoomName(after)),
        ...(dto.isActive === undefined
          ? {}
          : { estado: dto.isActive ? 'activado' : 'desactivado' }),
      },
    });
    return after;
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  async findInBusiness(businessId: string, id: string): Promise<Office> {
    const office = await this.officeRepository.findOne({
      where: { id, businessId },
      relations: { room: true },
    });
    if (!office) throw new NotFoundException(OFFICE_NOT_FOUND);
    return office;
  }

  // --- Con gente en la sala no se deja fuera de uso (SPEC-46) ---

  /** Alguien siendo atendido ahí, o médicos de ahí con pacientes esperando. */
  private async ensureCanBeDeactivated(office: Office): Promise<void> {
    const { attending, doctors } = await peopleInOffice(
      this.officeRepository.manager,
      office.businessId,
      office.id,
    );
    const problem = whyOfficeCannotClose(office.name, attending, doctors);
    if (problem) throw new BadRequestException(problem);
  }

  /** Hacia un servicio desactivado, con pacientes sin cerrar hoy. */
  private async ensureCanMoveTo(
    office: Office,
    service: Service,
  ): Promise<void> {
    if (service.isActive) return;
    const { open } = await peopleInOffice(
      this.officeRepository.manager,
      office.businessId,
      office.id,
    );
    const problem = whyCannotMoveToUnused({
      who: office.name,
      destination: service.name,
      inUse: false,
      open,
    });
    if (problem) throw new BadRequestException(problem);
  }

  // ---

  private async roomOf(businessId: string, id: string): Promise<Room> {
    const room = await this.officeRepository.manager.findOneBy(Room, {
      id,
      businessId,
    });
    if (!room) throw new NotFoundException(ROOM_NOT_FOUND);
    return room;
  }

  /** Los televisores que muestran esas salas cambian lo que muestran. */
  private async announceRooms(businessId: string, roomIds: (string | null)[]) {
    const screenIds = await screensShowing(
      this.officeRepository.manager,
      roomIds,
    );
    if (screenIds.length)
      this.realtime.publish(businessId, { type: 'screen.changed', screenIds });
  }

  private async inAdmissions(office: Office): Promise<boolean> {
    if (!office.serviceId) return false;
    return this.officeRepository.manager.existsBy(Service, {
      id: office.serviceId,
      isAdmissions: true,
    });
  }

  private async isDesk(office: Office): Promise<boolean> {
    return !!office.roomId && (await this.inAdmissions(office));
  }

  private async ensureNameFree(
    businessId: string,
    name: string,
    exceptId?: string,
  ) {
    const taken = await this.officeRepository.existsBy({
      businessId,
      nameKey: normalizedName(name),
      ...(exceptId ? { id: Not(exceptId) } : {}),
    });
    if (taken) throw new BadRequestException(nameTaken(name.trim()));
  }

  private async save(office: Office) {
    try {
      await this.officeRepository.save(office);
    } catch (error) {
      if (isUniqueViolation(error, OFFICE_NAME_UNIQUE))
        throw new BadRequestException(nameTaken(office.name));
      handleDBErrors(error, this.logger);
    }
  }
}

/** Si lo que viene cambia algo de como está (lo que no viene no cuenta). */
function changesSomething(
  current: ReturnType<typeof toPublicOffice>,
  dto: UpdateOfficeDto,
): boolean {
  const fields = [
    'name',
    'serviceId',
    'isActive',
    'number',
    'screenName',
    'roomId',
  ] as const;
  return fields.some(
    (f) => dto[f] !== undefined && (dto[f] ?? null) !== current[f],
  );
}

/** Para el registro: la sala por su nombre. */
const withRoomName = (office: ReturnType<typeof toPublicOffice>) => ({
  ...office,
  roomId: undefined,
  room: office.room?.name ?? null,
});

/** Con el número y el rótulo ya resueltos: el frontend no repite la regla. */
export function toPublicOffice(office: Office, isDesk: boolean) {
  return {
    id: office.id,
    name: office.name,
    serviceId: office.serviceId,
    isActive: office.isActive,
    number: office.number,
    roomId: office.roomId,
    /** SPEC-62: dónde esperan sus pacientes; null = falta elegirla. */
    room: office.room
      ? {
          id: office.room.id,
          name: office.room.name,
          floor: office.room.floor,
        }
      : null,
    screenName: office.screenName,
    /** SPEC-46: una ventanilla de admisiones; se maneja en Admisiones. */
    isDesk,
    // SPEC-43: con nombre en pantalla no se muestra ningún número.
    effectiveNumber: officeOnScreen(office).number,
    label: officeLabel(office),
    createdAt: office.createdAt,
    updatedAt: office.updatedAt,
  };
}
