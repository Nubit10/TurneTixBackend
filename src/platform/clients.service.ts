import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull, Not } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { isValidDate } from '../appointments/helpers/local-time';
import { BusinessesService } from '../businesses/businesses.service';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { comparableName } from '../appointment-imports/helpers/report-catalog';
import { ProfessionalSession } from '../doctor-access/entities/professional-session.entity';
import {
  EVENTS,
  type SecurityEventType,
} from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import {
  CLIENT_NOT_FOUND,
  ClientReaderService,
  type ClientRow,
} from './client-reader.service';
import type {
  ClientDataDto,
  CreateClientDto,
  CreateSiteDto,
  ListClientsDto,
  UpdateClientDto,
  UpdateSiteDto,
} from './dto/client.dto';
import { Organization } from './entities/organization.entity';
import { Payment } from './entities/payment.entity';
import { Plan } from './entities/plan.entity';
import { billingToday } from './helpers/billing';
import { codeFromName, freeCode } from './helpers/site-code';
import { PaymentsService } from './payments.service';

const SITE_NOT_FOUND = 'La sede indicada no existe.';
export const ABOVE_PLAN = 'above_plan_screens';

/** Los campos que se copian tal cual del formulario. */
const PLAIN_FIELDS = [
  'name',
  'taxId',
  'kind',
  'contactName',
  'contactPhone',
  'contactEmail',
  'planId',
  'period',
  'agreedMonthlyPrice',
  'hasAds',
  'contractNumber',
  'startsOn',
  'expiresOn',
  'notes',
] as const;

/** Los clientes de Turnetix y sus sedes (SPEC-56). */
@Injectable()
export class ClientsService {
  private readonly logger = new Logger(ClientsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly businesses: BusinessesService,
    private readonly reader: ClientReaderService,
    private readonly payments: PaymentsService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async findAll({ q, status }: ListClientsDto) {
    const clients = await this.reader.read();
    const wanted = q ? comparableName(q) : '';
    const found = wanted
      ? clients.filter((c) => comparableName(wordsOf(c)).includes(wanted))
      : clients;
    const byStatus: Record<string, number> = {};
    for (const c of found) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
    return {
      total: found.length,
      byStatus,
      clients: status ? found.filter((c) => c.status === status) : found,
    };
  }

  async findOne(id: string) {
    const [client, payments] = await Promise.all([
      this.reader.one(id),
      this.payments.ofClient(id),
    ]);
    return { ...client, payments };
  }

  /** El cliente, su primera sede y su dueño, todo o nada. */
  async create(
    user: AuthenticatedUser,
    dto: CreateClientDto,
    ip: string | null,
  ) {
    await this.businesses.ensureUsernameFree(dto.owner.username);
    const client = new Organization();
    const plan = await this.fill(client, dto);
    this.checkScreens(plan, dto.site);
    try {
      await this.dataSource.transaction(async (m) => {
        await m.save(client);
        const site = await BusinessesService.createSite(m, {
          organizationId: client.id,
          name: dto.site.name,
          code: await this.codeFor(m, dto.site),
          city: dto.site.city,
          department: dto.site.department,
          contractedScreens: dto.site.contractedScreens,
        });
        await m.update(Organization, client.id, { mainSiteId: site.id });
        await BusinessesService.createAdmin(m, site.id, dto.owner, client.id);
      });
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
    await this.record(user, ip, EVENTS.CLIENTE_CREADO, client.name, {
      clienteId: client.id,
      plan: plan?.name ?? null,
    });
    return this.findOne(client.id);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateClientDto,
    ip: string | null,
  ) {
    const client = await this.organization(id);
    const before = { ...client };
    await this.fill(client, dto);
    const changed = PLAIN_FIELDS.filter((k) => before[k] !== client[k]);
    if (changed.length) {
      try {
        await this.dataSource.manager.save(client);
      } catch (error) {
        handleDBErrors(error, this.logger);
      }
      await this.record(user, ip, EVENTS.CLIENTE_ACTUALIZADO, client.name, {
        clienteId: id,
        cambio: changed,
        antes: Object.fromEntries(changed.map((k) => [k, before[k]])),
      });
    }
    return this.findOne(id);
  }

  /** Apaga todas sus sedes: nadie entra, y los datos se conservan (regla 4). */
  async suspend(user: AuthenticatedUser, id: string, ip: string | null) {
    const client = await this.organization(id);
    if (client.suspendedAt)
      throw new BadRequestException(`${client.name} ya está suspendido.`);
    await this.dataSource.transaction(async (m) => {
      const sites = await m.find(Business, {
        where: { organizationId: id, isActive: true },
        select: { id: true },
      });
      const ids = sites.map((s) => s.id);
      await turnOff(m, ids);
      await m.update(Organization, id, {
        suspendedAt: new Date(),
        suspendedSiteIds: ids,
      });
    });
    await this.record(user, ip, EVENTS.CLIENTE_SUSPENDIDO, client.name, {
      clienteId: id,
    });
    return this.findOne(id);
  }

  async resume(user: AuthenticatedUser, id: string, ip: string | null) {
    const client = await this.organization(id);
    if (!client.suspendedAt)
      throw new BadRequestException(`${client.name} no está suspendido.`);
    await this.dataSource.transaction(async (m) => {
      // Solo las que apagó la suspensión: una sede cerrada antes sigue cerrada.
      if (client.suspendedSiteIds.length)
        await m.update(
          Business,
          { id: In(client.suspendedSiteIds), organizationId: id },
          { isActive: true },
        );
      await m.update(Organization, id, {
        suspendedAt: null,
        suspendedSiteIds: [],
      });
    });
    await this.record(user, ip, EVENTS.CLIENTE_REACTIVADO, client.name, {
      clienteId: id,
    });
    return this.findOne(id);
  }

  // --- Sedes ---

  async createSite(
    user: AuthenticatedUser,
    clientId: string,
    dto: CreateSiteDto,
    ip: string | null,
  ) {
    const client = await this.organization(clientId);
    if (client.suspendedAt)
      throw new BadRequestException(
        `${client.name} está suspendido. Reactívalo antes de agregar una sede.`,
      );
    this.checkScreens(client.plan ?? null, dto);
    await this.ensureSiteNameFree(clientId, dto.name);
    if (dto.admin) await this.businesses.ensureUsernameFree(dto.admin.username);
    try {
      await this.dataSource.transaction(async (m) => {
        const site = await BusinessesService.createSite(m, {
          organizationId: clientId,
          name: dto.name,
          code: await this.codeFor(m, dto),
          city: dto.city,
          department: dto.department,
          contractedScreens: dto.contractedScreens,
        });
        if (!client.mainSiteId)
          await m.update(Organization, clientId, { mainSiteId: site.id });
        if (dto.admin)
          await BusinessesService.createAdmin(m, site.id, dto.admin);
      });
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
    await this.record(user, ip, EVENTS.SEDE_CREADA, dto.name, {
      clienteId: clientId,
      cliente: client.name,
    });
    return this.findOne(clientId);
  }

  async updateSite(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSiteDto,
    ip: string | null,
  ) {
    const site = await this.dataSource.manager.findOne(Business, {
      where: { id },
      relations: { organization: { plan: true } },
    });
    if (!site?.organization) throw new NotFoundException(SITE_NOT_FOUND);
    const client = site.organization;
    if (dto.clientId && dto.clientId !== client.id)
      return this.moveSite(user, site, dto.clientId, ip);

    if (dto.name !== undefined && dto.name.trim() !== site.name)
      await this.ensureSiteNameFree(client.id, dto.name, id);
    if (
      dto.contractedScreens !== undefined &&
      dto.contractedScreens !== site.contractedScreens
    )
      this.checkScreens(client.plan ?? null, dto);
    if (dto.isActive && !site.isActive && client.suspendedAt)
      throw new BadRequestException(
        `${client.name} está suspendido. Reactiva el cliente para encender sus sedes.`,
      );

    const {
      // Nombre y municipio pasan por aquí: avisan a las pantallas abiertas.
      name,
      city,
      department,
      contractedScreens,
      isActive,
    } = dto;
    await this.businesses.update(id, {
      ...(name !== undefined ? { name } : {}),
      ...(city !== undefined ? { city: city ?? '' } : {}),
      ...(department !== undefined ? { department: department ?? '' } : {}),
    });
    await this.dataSource.transaction(async (m) => {
      if (contractedScreens !== undefined)
        await m.update(Business, id, { contractedScreens });
      if (isActive === false && site.isActive) await turnOff(m, [id]);
      if (isActive === true && !site.isActive)
        await m.update(Business, id, { isActive: true });
    });
    await this.record(user, ip, EVENTS.SEDE_ACTUALIZADA, name ?? site.name, {
      clienteId: client.id,
      sedeId: id,
      cambio: Object.keys(dto).filter(
        (k) => dto[k as keyof UpdateSiteDto] !== undefined,
      ),
    });
    return this.findOne(client.id);
  }

  /**
   * La sede pasa a otro cliente: así se juntan varias que se crearon por
   * separado. El dueño anterior no arrastra acceso a las sedes del nuevo.
   */
  private async moveSite(
    user: AuthenticatedUser,
    site: Business,
    targetId: string,
    ip: string | null,
  ) {
    const from = site.organization!;
    const target = await this.organization(targetId);
    if (from.suspendedAt || target.suspendedAt)
      throw new BadRequestException(
        'No se puede mover una sede con un cliente suspendido. Reactívalo primero.',
      );
    await this.ensureSiteNameFree(targetId, site.name);
    const others = await this.dataSource.manager.find(Business, {
      where: { organizationId: from.id, id: Not(site.id) },
      order: { createdAt: 'ASC' },
      select: { id: true },
    });
    if (
      !others.length &&
      (await this.dataSource.manager.existsBy(Payment, {
        organizationId: from.id,
      }))
    )
      throw new BadRequestException(
        `Es la única sede de ${from.name} y ese cliente tiene pagos registrados. No se puede mover.`,
      );
    await this.dataSource.transaction(async (m) => {
      await m.update(
        User,
        { businessId: site.id, organizationId: from.id },
        { organizationId: null },
      );
      await m.update(Business, site.id, { organizationId: targetId });
      if (!target.mainSiteId)
        await m.update(Organization, targetId, { mainSiteId: site.id });
      if (from.mainSiteId === site.id)
        await m.update(Organization, from.id, {
          mainSiteId: others[0]?.id ?? null,
        });
      // Sin sedes ni pagos, el cliente de antes queda vacío: se retira.
      if (!others.length) await m.delete(Organization, from.id);
    });
    await this.record(user, ip, EVENTS.SEDE_ACTUALIZADA, site.name, {
      sedeId: site.id,
      antes: from.name,
      ahora: target.name,
    });
    return this.findOne(targetId);
  }

  // --- Por dentro ---

  private async organization(id: string) {
    const client = await this.dataSource.manager.findOne(Organization, {
      where: { id },
      relations: { plan: true },
    });
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
    return client;
  }

  /** Pasa el formulario al cliente, con sus comprobaciones. Devuelve su plan. */
  private async fill(client: Organization, dto: Partial<ClientDataDto>) {
    const previousPlan = client.planId ?? null;
    for (const key of PLAIN_FIELDS)
      if (dto[key] !== undefined) Object.assign(client, { [key]: dto[key] });
    client.normalizeFields();

    if (client.taxId) {
      client.taxId = client.taxId.replace(/\./g, '');
      const same = await this.dataSource.manager.findOneBy(Organization, {
        taxId: client.taxId,
        ...(client.id ? { id: Not(client.id) } : {}),
      });
      if (same)
        throw new BadRequestException(
          `Ese NIT ya es de ${same.name}. Agrégale una sede a ese cliente.`,
        );
    }
    for (const date of [client.startsOn, client.expiresOn])
      if (date && !isValidDate(date))
        throw new BadRequestException(`La fecha ${date} no existe.`);

    let plan: Plan | null = null;
    if (client.planId) {
      plan = await this.dataSource.manager.findOneBy(Plan, {
        id: client.planId,
      });
      if (!plan) throw new NotFoundException('El plan elegido no existe.');
      if (!plan.isActive && previousPlan !== plan.id)
        throw new BadRequestException(
          `El plan ${plan.name} está apagado: no se puede asignar a más clientes.`,
        );
      // Sin fechas, empieza hoy y queda debiendo el primer pago.
      client.startsOn ??= billingToday();
      client.expiresOn ??= client.startsOn;
    }
    client.plan = plan;
    if (
      client.startsOn &&
      client.expiresOn &&
      client.expiresOn < client.startsOn
    )
      throw new BadRequestException(
        'El vencimiento no puede ser antes de la fecha de inicio.',
      );
    return plan;
  }

  /** Más que el máximo del plan, solo con la autorización expresa del dueño (regla 7). */
  private checkScreens(
    plan: Plan | null,
    dto: { contractedScreens?: number; authorizeExtraScreens?: boolean },
  ) {
    const wanted = dto.contractedScreens ?? 1;
    if (!plan || wanted <= plan.maxScreens || dto.authorizeExtraScreens) return;
    throw new BadRequestException({
      statusCode: 400,
      code: ABOVE_PLAN,
      message: `El plan ${plan.name} llega a ${plan.maxScreens} televisores por sede. Para poner ${wanted}, autorízalo.`,
    });
  }

  private async codeFor(
    m: EntityManager,
    site: { name: string; code?: string },
  ) {
    const rows = await m.find(Business, { select: { id: true, code: true } });
    const taken = new Set(rows.map((r) => r.code));
    if (site.code) {
      if (taken.has(site.code))
        throw new BadRequestException('Ya existe una sede con ese código.');
      return site.code;
    }
    return freeCode(codeFromName(site.name), taken);
  }

  private async ensureSiteNameFree(
    clientId: string,
    name: string,
    exceptId?: string,
  ) {
    const sites = await this.dataSource.manager.find(Business, {
      where: { organizationId: clientId },
      select: { id: true, name: true },
    });
    const wanted = comparableName(name);
    if (
      sites.some((s) => s.id !== exceptId && comparableName(s.name) === wanted)
    )
      throw new BadRequestException(
        `Este cliente ya tiene una sede llamada "${name.trim()}".`,
      );
  }

  private async record(
    user: AuthenticatedUser,
    ip: string | null,
    type: SecurityEventType,
    identifier: string,
    detail: Record<string, unknown>,
  ) {
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type,
      success: true,
      identifier,
      detail,
    });
  }
}

/** Apaga las sedes y cierra a sus médicos: los demás ya no pasan por `isActive`. */
async function turnOff(m: EntityManager, ids: string[]) {
  if (!ids.length) return;
  await m.update(Business, { id: In(ids) }, { isActive: false });
  await m.update(
    ProfessionalSession,
    { businessId: In(ids), revokedAt: IsNull() },
    { revokedAt: new Date() },
  );
}

const wordsOf = (c: ClientRow) =>
  [
    c.name,
    c.taxId,
    c.contactName,
    ...c.sites.flatMap((s) => [s.name, s.city, s.department]),
    ...c.owners.map((o) => o.fullName),
  ]
    .filter(Boolean)
    .join(' ');
