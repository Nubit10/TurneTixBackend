import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import {
  EVENTS,
  SecurityEventType,
} from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import { nameKeyOf } from '../screen-filter/helpers/coverage';
import {
  CreateIntegrationDto,
  DeliveriesQueryDto,
  RotateSecretDto,
  UpdateIntegrationDto,
} from './dto/integration.dto';
import { IntegrationDelivery } from './entities/integration-delivery.entity';
import { Integration } from './entities/integration.entity';
import { newApiKey, newSecret } from './helpers/api-key';
import { toPublicIntegration } from './helpers/public-integration';
import {
  resolvesToPublic,
  URL_NOT_ALLOWED,
  webhookUrlShapeProblem,
} from './helpers/webhook-url';
import { DeliveryStatus } from './interfaces/delivery-status';
import { IntegrationAuthService } from './core/integration-auth.service';
import { WebhookDispatcherService } from './webhooks/webhook-dispatcher.service';
import { ConnectionsRegistry } from './ws/connections.registry';

export const MAX_INTEGRATIONS = 10;
const NOT_FOUND = 'La conexión no existe.';
const NAME_TAKEN = (name: string) =>
  `Ya existe una conexión llamada "${name}".`;
const NOTHING_TO_CHANGE = 'Indica qué quieres cambiar de la conexión.';

/** Panel de conexiones (SPEC-32, sección `integrations`). */
@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);

  constructor(
    @InjectRepository(Integration)
    private readonly repo: Repository<Integration>,
    @InjectRepository(IntegrationDelivery)
    private readonly deliveries: Repository<IntegrationDelivery>,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly config: ConfigService,
    private readonly auth: IntegrationAuthService,
    private readonly dispatcher: WebhookDispatcherService,
    private readonly connections: ConnectionsRegistry,
  ) {}

  private get isDev() {
    return this.config.get<string>('STAGE') === 'dev';
  }

  private present(i: Integration) {
    return toPublicIntegration(i, this.connections.count(i.id));
  }

  async findAll(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const list = await this.repo.find({
      where: { businessId },
      order: { createdAt: 'ASC' },
    });
    return { integrations: list.map((i) => this.present(i)) };
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateIntegrationDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const count = await this.repo.countBy({ businessId });
    if (count >= MAX_INTEGRATIONS)
      throw new BadRequestException(
        `Llegaste al máximo de ${MAX_INTEGRATIONS} conexiones.`,
      );
    await this.ensureFreeName(businessId, dto.name);
    const webhookUrl = await this.checkedUrl(dto.webhookUrl ?? null);
    const key = newApiKey();
    const inboundSecret = newSecret();
    const webhookSecret = webhookUrl ? newSecret() : null;
    let saved: Integration;
    try {
      saved = await this.repo.save(
        this.repo.create({
          businessId,
          name: dto.name,
          nameKey: nameKeyOf(dto.name),
          scopes: unique(dto.scopes),
          keyPrefix: key.prefix,
          keyHash: key.hash,
          inboundSecretEncrypted: this.secrets.encrypt(inboundSecret),
          webhookUrl,
          webhookSecretEncrypted: webhookSecret
            ? this.secrets.encrypt(webhookSecret)
            : null,
          events: normalizeEvents(dto.events),
          createdBy: user.id,
        }),
      );
    } catch (error) {
      handleDBErrors(error, this.logger);
    }
    await this.record(user, ip, EVENTS.INTEGRACION_CREADA, saved, {
      scopes: saved.scopes,
      webhook: Boolean(webhookUrl),
    });
    return {
      integration: this.present(saved),
      apiKey: key.key,
      inboundSecret,
      webhookSecret,
    };
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateIntegrationDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const current = await this.findInBusiness(businessId, id);
    const keys = Object.keys(dto).filter(
      (k) => (dto as Record<string, unknown>)[k] !== undefined,
    );
    if (!keys.length) throw new BadRequestException(NOTHING_TO_CHANGE);

    const changes: Partial<Integration> = {};
    let newWebhookSecret: string | null = null;
    if (dto.name !== undefined && dto.name !== current.name) {
      if (nameKeyOf(dto.name) !== current.nameKey)
        await this.ensureFreeName(businessId, dto.name);
      changes.name = dto.name;
      changes.nameKey = nameKeyOf(dto.name);
    }
    if (dto.scopes !== undefined) changes.scopes = unique(dto.scopes);
    if (dto.isActive !== undefined) changes.isActive = dto.isActive;
    if (dto.events !== undefined) changes.events = normalizeEvents(dto.events);
    if (dto.webhookUrl !== undefined) {
      const url = await this.checkedUrl(dto.webhookUrl);
      changes.webhookUrl = url;
      // Guardar la URL otra vez la reactiva (regla de los 50 fallos).
      changes.webhookDisabled = false;
      changes.webhookFailures = 0;
      if (url) {
        const stored = await this.withSecrets(id);
        if (!stored.webhookSecretEncrypted) {
          newWebhookSecret = newSecret();
          changes.webhookSecretEncrypted =
            this.secrets.encrypt(newWebhookSecret);
        }
      }
    }
    await this.repo.update({ id, businessId }, changes);
    const saved = await this.findInBusiness(businessId, id);
    this.auth.forget(id);
    if (saved.isActive === false || dto.scopes !== undefined)
      this.connections.closeAll(id, 4010, 'La conexión cambió.');
    else this.connections.refresh(saved);
    await this.record(user, ip, EVENTS.INTEGRACION_ACTUALIZADA, saved, {
      cambios: keys,
    });
    return {
      integration: this.present(saved),
      ...(newWebhookSecret ? { webhookSecret: newWebhookSecret } : {}),
    };
  }

  async rotateKey(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    await this.findInBusiness(businessId, id);
    const key = newApiKey();
    await this.repo.update(
      { id, businessId },
      { keyPrefix: key.prefix, keyHash: key.hash },
    );
    this.auth.forget(id);
    this.connections.closeAll(id, 4010, 'La llave cambió.');
    const saved = await this.findInBusiness(businessId, id);
    await this.record(user, ip, EVENTS.INTEGRACION_LLAVE_ROTADA, saved, {});
    return { integration: this.present(saved), apiKey: key.key };
  }

  async rotateSecret(
    user: AuthenticatedUser,
    id: string,
    dto: RotateSecretDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const current = await this.findInBusiness(businessId, id);
    if (dto.which === 'webhook' && !current.webhookUrl)
      throw new BadRequestException(
        'Esta conexión no tiene webhook: guarda primero su URL.',
      );
    const secret = newSecret();
    await this.repo.update(
      { id, businessId },
      dto.which === 'inbound'
        ? { inboundSecretEncrypted: this.secrets.encrypt(secret) }
        : { webhookSecretEncrypted: this.secrets.encrypt(secret) },
    );
    this.auth.forget(id);
    await this.record(user, ip, EVENTS.INTEGRACION_SECRETO_ROTADO, current, {
      cual: dto.which,
    });
    return {
      integration: this.present(await this.findInBusiness(businessId, id)),
      secret,
    };
  }

  async test(user: AuthenticatedUser, id: string) {
    const businessId = requireBusiness(user);
    const integration = await this.findInBusiness(businessId, id);
    if (!integration.webhookUrl)
      throw new BadRequestException(
        'Esta conexión no tiene webhook: guarda primero su URL.',
      );
    return this.dispatcher.ping(integration);
  }

  async listDeliveries(
    user: AuthenticatedUser,
    id: string,
    query: DeliveriesQueryDto,
  ) {
    const businessId = requireBusiness(user);
    await this.findInBusiness(businessId, id);
    const [items, total] = await this.deliveries.findAndCount({
      where: {
        integrationId: id,
        ...(query.status ? { status: query.status as DeliveryStatus } : {}),
      },
      order: { createdAt: 'DESC' },
      take: query.limit ?? 50,
      skip: query.offset ?? 0,
    });
    return { items, total };
  }

  async retryDelivery(user: AuthenticatedUser, id: string, deliveryId: string) {
    const businessId = requireBusiness(user);
    await this.findInBusiness(businessId, id);
    const delivery = await this.deliveries.findOneBy({
      id: deliveryId,
      integrationId: id,
    });
    if (!delivery) throw new NotFoundException('La entrega no existe.');
    if (delivery.status === DeliveryStatus.DELIVERED)
      throw new BadRequestException('Esta entrega ya llegó.');
    await this.deliveries.update(
      { id: deliveryId },
      { status: DeliveryStatus.PENDING, nextAttemptAt: new Date() },
    );
    this.dispatcher.wake();
    return {
      delivery: await this.deliveries.findOneByOrFail({ id: deliveryId }),
    };
  }

  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const current = await this.findInBusiness(businessId, id);
    await this.deliveries.delete({ integrationId: id });
    await this.repo.delete({ id, businessId });
    this.auth.forget(id);
    this.connections.closeAll(id, 4010, 'La conexión fue borrada.');
    await this.record(user, ip, EVENTS.INTEGRACION_BORRADA, current, {});
    return { ok: true };
  }

  // --- apoyo ---

  async findInBusiness(businessId: string, id: string): Promise<Integration> {
    const found = await this.repo.findOneBy({ id, businessId });
    if (!found) throw new NotFoundException(NOT_FOUND);
    return found;
  }

  private withSecrets(id: string) {
    return this.repo
      .createQueryBuilder('i')
      .addSelect('i.webhookSecretEncrypted')
      .where('i.id = :id', { id })
      .getOneOrFail();
  }

  private async ensureFreeName(businessId: string, name: string) {
    if (await this.repo.existsBy({ businessId, nameKey: nameKeyOf(name) }))
      throw new BadRequestException(NAME_TAKEN(name));
  }

  private async checkedUrl(raw: string | null): Promise<string | null> {
    if (raw === null || raw === '') return null;
    const problem = webhookUrlShapeProblem(raw, this.isDev);
    if (problem) throw new BadRequestException(problem);
    if (!(await resolvesToPublic(raw, this.isDev)))
      throw new BadRequestException(URL_NOT_ALLOWED);
    return raw;
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    type: SecurityEventType,
    integration: Integration,
    detail: Record<string, unknown>,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type,
      success: true,
      identifier: integration.name,
      detail: { integrationId: integration.id, ...detail },
    });
  }
}

const unique = (list: string[]) => [...new Set(list)];

function normalizeEvents(events: string[] | undefined): string[] {
  if (!events || events.includes('*')) return ['*'];
  return unique(events);
}
