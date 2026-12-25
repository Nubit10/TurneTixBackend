import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/interfaces/user-role';
import { Business } from '../../businesses/entities/business.entity';
import { networkOf } from '../../security/helpers/network-of';
import { RateLimiter } from '../../security/helpers/rate-limiter';
import { EVENTS } from '../../security/interfaces/security-events';
import { SecretsService } from '../../security/secrets.service';
import { SecurityEventsService } from '../../security/security-events.service';
import { Integration } from '../entities/integration.entity';
import { hashKey, isWellFormedKey } from '../helpers/api-key';
import { fail, IntegrationError } from '../helpers/integration-error';
import { Scope } from '../helpers/scopes';
import { verifySignature } from '../helpers/signature';

/** Una conexión autenticada, con su negocio. */
export interface IntegrationContext {
  integration: Integration;
  business: Pick<Business, 'id' | 'code' | 'name' | 'timeZone'>;
}

export const RATE_LIMIT = { perMinute: 600, windowMs: 60_000 } as const;
const BAD_KEY_LIMIT = { failures: 20, windowMs: 10 * 60_000 } as const;
const CACHE_MS = 30_000;
const TOUCH_EVERY_MS = 60_000;

const INVALID_KEY = 'La llave de la API no es válida.';

/**
 * Quién llama a la API de integración: la llave (o la firma del webhook
 * entrante), el freno por conexión y el usuario "sintético" con el que el
 * núcleo llama a los services de siempre (SPEC-32, reglas 1–3).
 */
@Injectable()
export class IntegrationAuthService {
  private readonly cache = new Map<
    string,
    { ctx: IntegrationContext; at: number }
  >();
  private readonly touched = new Map<string, number>();

  constructor(
    @InjectRepository(Integration)
    private readonly repo: Repository<Integration>,
    private readonly limiter: RateLimiter,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Llave `dtk_live_…` → conexión activa, o 401/429. */
  async byApiKey(
    rawKey: string | undefined,
    ip: string | null,
  ): Promise<IntegrationContext> {
    this.ensureNotBlocked(ip);
    const key = (rawKey ?? '').trim();
    if (!isWellFormedKey(key)) return this.rejectKey(ip);
    const hash = hashKey(key);
    const cached = this.cache.get(hash);
    let ctx = cached && Date.now() - cached.at < CACHE_MS ? cached.ctx : null;
    if (!ctx) {
      const integration = await this.repo
        .createQueryBuilder('i')
        .where('i.keyHash = :hash', { hash })
        .getOne();
      if (!integration) return this.rejectKey(ip);
      ctx = await this.contextOf(integration);
      this.cache.set(hash, { ctx, at: Date.now() });
    }
    return this.admit(ctx);
  }

  /** Webhook entrante: la conexión por id y su firma sobre el cuerpo crudo. */
  async bySignature(
    integrationId: string | undefined,
    signature: string | undefined,
    rawBody: string,
    ip: string | null,
  ): Promise<IntegrationContext> {
    this.ensureNotBlocked(ip);
    const id = (integrationId ?? '').trim();
    const integration = /^[0-9a-f-]{36}$/i.test(id)
      ? await this.repo
          .createQueryBuilder('i')
          .addSelect('i.inboundSecretEncrypted')
          .where('i.id = :id', { id })
          .getOne()
      : null;
    const secret = integration
      ? this.secrets.decrypt(integration.inboundSecretEncrypted)
      : null;
    if (
      !integration ||
      !secret ||
      !verifySignature(secret, signature, rawBody)
    ) {
      this.limiter.addFailure(
        'integration-key',
        networkOf(ip) ?? 'sin-ip',
        BAD_KEY_LIMIT.windowMs,
      );
      throw fail(
        'invalid_signature',
        'La firma del webhook no es válida o venció (más de 5 minutos).',
      );
    }
    return this.admit(await this.contextOf(integration));
  }

  /** Olvida lo guardado de una conexión (cambió su llave, permisos o estado). */
  forget(integrationId: string) {
    for (const [hash, entry] of this.cache)
      if (entry.ctx.integration.id === integrationId) this.cache.delete(hash);
  }

  /** 403 `missing_scope` si la conexión no tiene el permiso. */
  requireScope(ctx: IntegrationContext, scope: Scope) {
    if (!ctx.integration.scopes.includes(scope))
      throw new IntegrationError(
        403,
        'missing_scope',
        `Esta conexión no tiene el permiso "${scope}".`,
        undefined,
        { scope },
      );
  }

  /** Freno de 600 por minuto por conexión (REST + WebSocket + webhook). */
  hit(ctx: IntegrationContext) {
    const result = this.limiter.hit(
      'integration',
      ctx.integration.id,
      RATE_LIMIT.perMinute,
      RATE_LIMIT.windowMs,
    );
    if (!result.allowed)
      throw new IntegrationError(
        429,
        'rate_limited',
        `Demasiadas peticiones: el tope es ${RATE_LIMIT.perMinute} por minuto.`,
        undefined,
        { retryAfter: result.retryAfterSeconds },
      );
  }

  /** El usuario con el que el núcleo llama a los services del panel. */
  actorOf(ctx: IntegrationContext): AuthenticatedUser {
    const { integration } = ctx;
    return {
      id: integration.id,
      businessId: integration.businessId,
      fullName: `Integración: ${integration.name}`,
      username: `integration:${integration.id}`,
      role: UserRole.ADMIN,
      area: null,
      isActive: true,
      sections: null,
      credentialsVersion: 0,
      createdAt: integration.createdAt,
      updatedAt: integration.updatedAt,
      sessionId: `integration:${integration.id}`,
      sessionStartedAt: Date.now(),
    } as AuthenticatedUser;
  }

  private async contextOf(
    integration: Integration,
  ): Promise<IntegrationContext> {
    const business = await this.repo.manager.findOne(Business, {
      where: { id: integration.businessId },
      select: {
        id: true,
        code: true,
        name: true,
        timeZone: true,
        isActive: true,
      },
    });
    if (!business || !business.isActive)
      throw fail(
        'integration_disabled',
        'El negocio de esta conexión no está activo.',
      );
    return { integration, business };
  }

  private admit(ctx: IntegrationContext): IntegrationContext {
    if (!ctx.integration.isActive)
      throw fail(
        'integration_disabled',
        'Esta conexión está apagada en el panel de DigiTurno.',
      );
    this.hit(ctx);
    this.touch(ctx.integration.id);
    return ctx;
  }

  private touch(id: string) {
    const last = this.touched.get(id) ?? 0;
    if (Date.now() - last < TOUCH_EVERY_MS) return;
    this.touched.set(id, Date.now());
    void this.repo
      .update({ id }, { lastUsedAt: new Date() })
      .catch(() => undefined);
  }

  private ensureNotBlocked(ip: string | null) {
    if (
      this.limiter.isOverFailures(
        'integration-key',
        networkOf(ip) ?? 'sin-ip',
        BAD_KEY_LIMIT.failures,
      )
    )
      throw new IntegrationError(
        429,
        'rate_limited',
        'Demasiados intentos con llaves o firmas inválidas desde esta red. Espera unos minutos.',
        undefined,
        { retryAfter: 600 },
      );
  }

  private rejectKey(ip: string | null): never {
    this.limiter.addFailure(
      'integration-key',
      networkOf(ip) ?? 'sin-ip',
      BAD_KEY_LIMIT.windowMs,
    );
    void this.securityEvents.record({
      businessId: null,
      type: EVENTS.INTEGRACION_LLAVE_RECHAZADA,
      success: false,
      ip,
    });
    throw fail('invalid_api_key', INVALID_KEY);
  }
}
