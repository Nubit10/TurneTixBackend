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
import { screensOfRooms } from '../screens/helpers/room-screens';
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
import { CreateOfficeDto } from './dto/create-office.dto';
import { ListOfficesDto } from './dto/list-offices.dto';
import { UpdateOfficeDto } from './dto/update-office.dto';
import { Office, OFFICE_NAME_UNIQUE } from './entities/office.entity';
import { officeLabel, officeOnScreen } from './helpers/office-number';

export const OFFICE_NOT_FOUND = 'El consultorio indicado no existe.';
const ROOM_NOT_FOUND = 'La sala indicada no existe.';
const DESK_ROOM =
  'Es una ventanilla de admisión: su sala se cambia en Salas, en "Ventanillas".';
const DESK_SCREEN_NAME =
  'Es una ventanilla de admisión: el paciente la ve por su nombre. Cámbialo en Salas, en "Ventanillas".';
const DESKS_IN_ROOMS =
  'Las ventanillas de admisión se agregan en Salas, en "Ventanillas".';
const ROOM_TO_ADMISSIONS =
  'Un consultorio con sala no puede pasar al servicio de admisiones. Quítale la sala primero.';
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
      order: { name: 'ASC' },
    });
    return offices.map(toPublicOffice);
  }

  async findOne(user: AuthenticatedUser, id: string) {
    return toPublicOffice(await this.findInBusiness(requireBusiness(user), id));
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateOfficeDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const service = dto.serviceId
      ? await this.servicesService.findInBusiness(businessId, dto.serviceId)
      : null;
    if (dto.roomId) {
      if (service?.isAdmissions) throw new BadRequestException(DESKS_IN_ROOMS);
      await this.ensureRoom(businessId, dto.roomId);
    }
    await this.ensureNameFree(businessId, dto.name);

    const office = this.officeRepository.create({
      businessId,
      name: dto.name,
      serviceId: dto.serviceId ?? null,
      isActive: dto.isActive ?? true,
      number: dto.number ?? null,
      roomId: dto.roomId ?? null,
      screenName: dto.screenName ?? null,
    });
    await this.save(office);
    await this.announceRooms(businessId, [office.roomId]);

    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.MODULO_CREADO,
      success: true,
      identifier: office.name,
    });
    return toPublicOffice(office);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateOfficeDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const office = await this.findInBusiness(businessId, id);
    const before = toPublicOffice(office);
    const roomBefore = office.roomId;
    const manager = this.officeRepository.manager;
    const inAdmissions =
      !!office.serviceId &&
      (await manager.existsBy(Service, {
        id: office.serviceId,
        isAdmissions: true,
      }));
    const isDesk = inAdmissions && !!office.roomId;
    if (isDesk && dto.screenName)
      throw new BadRequestException(DESK_SCREEN_NAME);

    if (dto.serviceId) {
      const service = await this.servicesService.findInBusiness(
        businessId,
        dto.serviceId,
      );
      this.ensureCanMoveTo(office, service);
      // SPEC-38: un consultorio con sala que pasa a admisiones sería una ventanilla.
      if (
        service.isAdmissions &&
        !isDesk &&
        (dto.roomId === undefined ? office.roomId : dto.roomId)
      )
        throw new BadRequestException(ROOM_TO_ADMISSIONS);
    }
    // SPEC-38: la sala de un consultorio (una sola, D3).
    if (dto.roomId !== undefined && dto.roomId !== office.roomId) {
      if (isDesk) throw new BadRequestException(DESK_ROOM);
      if (dto.roomId) {
        if (inAdmissions && dto.serviceId === undefined)
          throw new BadRequestException(DESKS_IN_ROOMS);
        await this.ensureRoom(businessId, dto.roomId);
      }
      office.roomId = dto.roomId;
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
      this.ensureCanBeDeactivated(office);
    if (dto.isActive !== undefined) office.isActive = dto.isActive;

    await this.save(office);
    if (office.roomId !== roomBefore)
      await this.announceRooms(businessId, [roomBefore, office.roomId]);

    const after = toPublicOffice(office);
    // SPEC-43: los televisores lo repintan sin recargar.
    if (SHOWN_FIELDS.some((f) => before[f] !== after[f]))
      this.realtime.publish(businessId, { type: 'board.changed' });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.MODULO_ACTUALIZADO,
      success: true,
      identifier: office.name,
      detail: {
        changes: changedFields(before, after),
        ...(dto.isActive === undefined
          ? {}
          : { estado: dto.isActive ? 'activado' : 'desactivado' }),
      },
    });
    return after;
  }

  /** Un id de otro negocio responde 404: no se delata que existe. */
  async findInBusiness(businessId: string, id: string): Promise<Office> {
    const office = await this.officeRepository.findOneBy({ id, businessId });
    if (!office) throw new NotFoundException(OFFICE_NOT_FOUND);
    return office;
  }

  // --- Reglas que completan módulos posteriores (SPEC-04). Hoy no hay
  // turnos ni médicos que contar. ---

  /** Turno siendo atendido ahí, o médicos de ahí con pacientes en sala (módulo 6). */
  private ensureCanBeDeactivated(office: Office): void {
    void office;
  }

  /** Hacia un servicio inactivo, con pacientes sin cerrar hoy (módulo 6). */
  private ensureCanMoveTo(office: Office, service: Service): void {
    void office;
    void service;
  }

  // ---

  private async ensureRoom(businessId: string, roomId: string) {
    const exists = await this.officeRepository.manager.existsBy(Room, {
      id: roomId,
      businessId,
    });
    if (!exists) throw new NotFoundException(ROOM_NOT_FOUND);
  }

  /** SPEC-38: a los televisores que muestran los consultorios de esas salas. */
  private async announceRooms(
    businessId: string,
    roomIds: ReadonlyArray<string | null>,
  ) {
    const screenIds = await screensOfRooms(
      this.officeRepository.manager,
      businessId,
      roomIds,
    );
    if (screenIds.length)
      this.realtime.publish(businessId, { type: 'screen.changed', screenIds });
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

/** Con el número y el rótulo ya resueltos: el frontend no repite la regla. */
export function toPublicOffice(office: Office) {
  return {
    id: office.id,
    name: office.name,
    serviceId: office.serviceId,
    isActive: office.isActive,
    number: office.number,
    roomId: office.roomId,
    screenName: office.screenName,
    // SPEC-43: con nombre en pantalla no se muestra ningún número.
    effectiveNumber: officeOnScreen(office).number,
    label: officeLabel(office),
    createdAt: office.createdAt,
    updatedAt: office.updatedAt,
  };
}
