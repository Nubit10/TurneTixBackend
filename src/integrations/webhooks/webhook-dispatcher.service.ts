import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import {
  outgoingRequest,
  OutgoingTimeout,
} from '../../common/helpers/outgoing-request';
import { InternalAddressError } from '../../common/helpers/private-network';
import { EVENTS } from '../../security/interfaces/security-events';
import { SecretsService } from '../../security/secrets.service';
import { SecurityEventsService } from '../../security/security-events.service';
import { IntegrationDelivery } from '../entities/integration-delivery.entity';
import { IntegrationEvent } from '../entities/integration-event.entity';
import { Integration } from '../entities/integration.entity';
import { EventEnvelope, toEnvelope } from '../helpers/envelope';
import { signatureHeader } from '../helpers/signature';
import { ulid } from '../helpers/ulid';
import { DeliveryStatus } from '../interfaces/delivery-status';
import { IntegrationEventsService } from '../events/integration-events.service';

/** Pausas entre intentos: 1 min, 5 min, 30 min, 2 h, 6 h, 12 h (7 intentos). */
export const RETRY_SECONDS = [60, 300, 1800, 7200, 21600, 43200];
export const MAX_ATTEMPTS = RETRY_SECONDS.length + 1;
export const DISABLE_AFTER_FAILURES = 50;
export const TIMEOUT_MS = 10_000;
const POLL_MS = 2_000;
const LEASE_SECONDS = 60;
const CLAIM = 50;
/**
 * Lo que gasta como mucho una conexión en cada vuelta (SPEC-57). Un sistema que
 * tarda 10 s en contestar retenía los avisos de todos los negocios, y al pasar
 * del préstamo los suyos se mandaban dos veces.
 */
const TURN_MS = 15_000;

export interface SendResult {
  delivered: boolean;
  statusCode: number | null;
  ms: number;
  error?: string;
}

/** Webhook saliente (SPEC-32, sección E): firma, reintentos y apagado. */
@Injectable()
export class WebhookDispatcherService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(WebhookDispatcherService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private again = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    events: IntegrationEventsService,
  ) {
    events.onDeliveries = () => this.wake();
  }

  private get isDev() {
    return this.config.get<string>('STAGE') === 'dev';
  }

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), POLL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  wake() {
    void this.run();
  }

  async run() {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        await this.dispatchDue();
      } while (this.again);
    } catch (error) {
      this.logger.error(error instanceof Error ? error.stack : String(error));
    } finally {
      this.busy = false;
    }
  }

  /** Toma las entregas vencidas (con un "préstamo" de 60 s) y las manda. */
  private async dispatchDue() {
    const claimed: IntegrationDelivery[] = await this.dataSource
      .query(
        `UPDATE integration_deliveries d
          SET "nextAttemptAt" = now() + interval '${LEASE_SECONDS} seconds'
        WHERE d.id IN (
          SELECT x.id FROM integration_deliveries x
            JOIN integrations i ON i.id = x."integrationId"
           WHERE x.status = 'PENDING' AND x."nextAttemptAt" <= now()
             AND i."isActive" AND NOT i."webhookDisabled" AND i."webhookUrl" IS NOT NULL
           ORDER BY x."eventId"
           LIMIT ${CLAIM}
           FOR UPDATE OF x SKIP LOCKED)
      RETURNING d.*`,
      )
      .then((r: [IntegrationDelivery[], number] | IntegrationDelivery[]) =>
        Array.isArray(r[0]) ? r[0] : (r as IntegrationDelivery[]),
      );
    if (!claimed.length) return;
    const byIntegration = new Map<string, IntegrationDelivery[]>();
    for (const d of claimed)
      byIntegration.set(d.integrationId, [
        ...(byIntegration.get(d.integrationId) ?? []),
        d,
      ]);
    await Promise.all(
      [...byIntegration.entries()].map(async ([integrationId, list]) => {
        const integration = await this.withSecret(integrationId);
        if (!integration) return;
        const events = await this.dataSource
          .getRepository(IntegrationEvent)
          .findBy({ id: In(list.map((d) => d.eventId)) });
        const byId = new Map(events.map((e) => [e.id, e]));
        const code = await this.businessCode(integration.businessId);
        const until = Date.now() + TURN_MS;
        // En orden de evento, uno a la vez por conexión.
        const inOrder = list.sort((a, b) => (a.eventId < b.eventId ? -1 : 1));
        for (const [at, delivery] of inOrder.entries()) {
          if (Date.now() > until) {
            await this.giveBack(inOrder.slice(at));
            break;
          }
          const event = byId.get(delivery.eventId);
          if (!event) {
            await this.finish(
              delivery,
              {
                delivered: false,
                statusCode: null,
                ms: 0,
                error: 'El evento ya no existe.',
              },
              true,
            );
            continue;
          }
          const result = await this.send(integration, toEnvelope(event, code));
          await this.finish(delivery, result);
          await this.countFailure(integration, result.delivered);
          if (!result.delivered && integration.webhookDisabled) break;
        }
      }),
    );
    this.again = claimed.length === CLAIM;
  }

  /** Las que no alcanzaron su turno vuelven a la fila, sin contar un intento. */
  private async giveBack(deliveries: IntegrationDelivery[]) {
    await this.dataSource
      .getRepository(IntegrationDelivery)
      .update(
        { id: In(deliveries.map((d) => d.id)) },
        { nextAttemptAt: new Date() },
      );
  }

  private async finish(
    delivery: IntegrationDelivery,
    result: SendResult,
    final = false,
  ) {
    const attempts = delivery.attempts + 1;
    const failed = !result.delivered && (final || attempts >= MAX_ATTEMPTS);
    await this.dataSource.getRepository(IntegrationDelivery).update(
      { id: delivery.id },
      {
        attempts,
        lastStatusCode: result.statusCode,
        lastError: result.error ? result.error.slice(0, 300) : null,
        lastMs: result.ms,
        status: result.delivered
          ? DeliveryStatus.DELIVERED
          : failed
            ? DeliveryStatus.FAILED
            : DeliveryStatus.PENDING,
        deliveredAt: result.delivered ? new Date() : null,
        nextAttemptAt:
          result.delivered || failed
            ? null
            : new Date(Date.now() + RETRY_SECONDS[attempts - 1] * 1000),
      },
    );
  }

  /** 50 fallos seguidos apagan el webhook; un éxito pone el contador en cero. */
  private async countFailure(integration: Integration, delivered: boolean) {
    const repo = this.dataSource.getRepository(Integration);
    if (delivered) {
      if (integration.webhookFailures) {
        integration.webhookFailures = 0;
        await repo.update({ id: integration.id }, { webhookFailures: 0 });
      }
      return;
    }
    integration.webhookFailures += 1;
    const disable =
      integration.webhookFailures >= DISABLE_AFTER_FAILURES &&
      !integration.webhookDisabled;
    if (disable) integration.webhookDisabled = true;
    await repo.update(
      { id: integration.id },
      {
        webhookFailures: integration.webhookFailures,
        ...(disable ? { webhookDisabled: true } : {}),
      },
    );
    if (disable)
      await this.securityEvents.record({
        businessId: integration.businessId,
        type: EVENTS.INTEGRACION_WEBHOOK_APAGADO,
        success: true,
        identifier: integration.name,
        detail: {
          integrationId: integration.id,
          fallos: integration.webhookFailures,
        },
      });
  }

  /** `POST /integrations/:id/test`: un `ping` ahora mismo, sin reintentos. */
  async ping(target: Integration): Promise<SendResult> {
    const integration = await this.withSecret(target.id);
    if (!integration)
      return {
        delivered: false,
        statusCode: null,
        ms: 0,
        error: 'La conexión no existe.',
      };
    const envelope: EventEnvelope = {
      id: ulid(),
      type: 'ping',
      version: 1,
      occurredAt: new Date().toISOString(),
      business: { code: await this.businessCode(integration.businessId) },
      data: {},
    };
    const result = await this.send(integration, envelope);
    if (result.delivered)
      await this.dataSource
        .getRepository(Integration)
        .update(
          { id: integration.id },
          { webhookFailures: 0, webhookDisabled: false },
        );
    return result;
  }

  /** Un POST firmado, 10 s como máximo, sin seguir redirecciones. */
  async send(
    integration: Integration,
    envelope: EventEnvelope,
  ): Promise<SendResult> {
    const started = Date.now();
    const url = integration.webhookUrl;
    const secret = integration.webhookSecretEncrypted
      ? this.secrets.decrypt(integration.webhookSecretEncrypted)
      : null;
    if (!url || !secret)
      return {
        delivered: false,
        statusCode: null,
        ms: 0,
        error: 'Sin URL o sin secreto.',
      };
    const body = JSON.stringify(envelope);
    const failure = (error: string): SendResult => ({
      delivered: false,
      statusCode: null,
      ms: Date.now() - started,
      error,
    });
    try {
      const { status } = await outgoingRequest({
        method: 'POST',
        url: new URL(url),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'DigiTurno-Webhooks/1',
          'X-DigiTurno-Event': envelope.type,
          'X-DigiTurno-Event-Id': envelope.id,
          'X-DigiTurno-Integration': integration.id,
          'X-DigiTurno-Signature': signatureHeader(secret, body),
        },
        body,
        timeoutMs: TIMEOUT_MS,
        // Lo que contesten no interesa: solo el código.
        maxBytes: 0,
        allowPrivate: this.isDev,
      });
      const ms = Date.now() - started;
      return status >= 200 && status < 300
        ? { delivered: true, statusCode: status, ms }
        : {
            delivered: false,
            statusCode: status,
            ms,
            error: `Respondió ${status}.`,
          };
    } catch (error) {
      if (error instanceof InternalAddressError)
        return failure('La URL resuelve a una dirección interna.');
      return failure(
        error instanceof OutgoingTimeout
          ? `No respondió en ${TIMEOUT_MS / 1000} s.`
          : `No se pudo conectar: ${(error as Error)?.message ?? String(error)}`,
      );
    }
  }

  private withSecret(id: string) {
    return this.dataSource
      .getRepository(Integration)
      .createQueryBuilder('i')
      .addSelect('i.webhookSecretEncrypted')
      .where('i.id = :id', { id })
      .getOne();
  }

  private async businessCode(id: string) {
    const b = await this.dataSource
      .getRepository(Business)
      .findOne({ where: { id }, select: { id: true, code: true } });
    return b?.code ?? '';
  }
}
