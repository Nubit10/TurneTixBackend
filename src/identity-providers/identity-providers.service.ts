import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { RateLimiter } from '../security/helpers/rate-limiter';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import { TestLoginDto } from './dto/test-login.dto';
import { IdentityProvider } from './entities/identity-provider.entity';
import {
  cleanProvider,
  mergeSecrets,
  ProviderConfigProblem,
  type ProviderSecrets,
} from './helpers/provider-config';
import { IdentityVerifierService } from './identity-verifier.service';

const NOT_FOUND =
  'Este negocio todavía no tiene configurado el inicio de sesión con su sistema.';
/** "Probar" manda contraseñas reales afuera: 20 por negocio cada 10 minutos. */
const TESTS_PER_WINDOW = 20;
const TEST_WINDOW_MS = 10 * 60 * 1000;

/**
 * El panel del proveedor de identidad (SPEC-33): Ajustes → Integraciones →
 * Inicio de sesión. Uno por negocio, por eso sin id en la ruta.
 */
@Injectable()
export class IdentityProvidersService {
  constructor(
    @InjectRepository(IdentityProvider)
    private readonly repo: Repository<IdentityProvider>,
    private readonly verifier: IdentityVerifierService,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly limiter: RateLimiter,
  ) {}

  async get(user: AuthenticatedUser) {
    const provider = await this.repo.findOneBy({
      businessId: requireBusiness(user),
    });
    return {
      provider: provider
        ? this.toPublic(provider, await this.verifier.secretsOf(provider.id))
        : null,
    };
  }

  /** Crea o reemplaza. Las cabeceras secretas que no se manden, se conservan. */
  async save(user: AuthenticatedUser, body: unknown, ip: string | null) {
    const businessId = requireBusiness(user);
    let clean: ReturnType<typeof cleanProvider>;
    try {
      clean = cleanProvider(body);
    } catch (error) {
      if (error instanceof ProviderConfigProblem)
        throw new BadRequestException({
          statusCode: 400,
          field: error.field,
          message: error.message,
        });
      throw error;
    }
    const existing = await this.repo.findOneBy({ businessId });
    const secrets = mergeSecrets(
      existing ? await this.verifier.secretsOf(existing.id) : {},
      clean.secrets,
    );
    const values = {
      businessId,
      kind: clean.kind,
      displayName: clean.displayName,
      isActive: clean.isActive,
      config: clean.config,
      secretsEncrypted: this.secrets.encrypt(JSON.stringify(secrets)),
      updatedBy: user.id,
    };
    if (existing) await this.repo.update({ id: existing.id }, values);
    else await this.repo.save(this.repo.create(values));

    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PROVEEDOR_IDENTIDAD_ACTUALIZADO,
      success: true,
      identifier: user.username,
      detail: {
        accion: existing ? 'actualizado' : 'creado',
        sistema: clean.displayName,
        activo: clean.isActive,
        host: new URL(clean.config.url).host,
        cabecerasSecretas: Object.keys(secrets.headers ?? {}),
      },
    });
    return this.get(user);
  }

  /**
   * "Probar": qué respondió el sistema (código, tiempo y si pasó la regla),
   * sin la contraseña ni el cuerpo de la respuesta. No toca cuentas.
   */
  async test(user: AuthenticatedUser, dto: TestLoginDto, ip: string | null) {
    const businessId = requireBusiness(user);
    const provider = await this.repo.findOneBy({ businessId });
    if (!provider) throw new NotFoundException(NOT_FOUND);

    const brake = this.limiter.hit(
      'identity_provider_test',
      businessId,
      TESTS_PER_WINDOW,
      TEST_WINDOW_MS,
    );
    if (!brake.allowed)
      throw new HttpException(
        {
          statusCode: 429,
          message:
            'Hiciste muchas pruebas seguidas. Espera unos minutos y vuelve a intentarlo.',
          retryAfter: brake.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const outcome = await this.verifier.call(
      provider,
      dto.username.trim(),
      dto.password,
    );
    const ok = outcome.result === 'accepted';
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.PROVEEDOR_IDENTIDAD_PROBADO,
      success: ok,
      identifier: user.username,
      detail: {
        sistema: provider.displayName,
        usuarioProbado: dto.username.trim().slice(0, 80),
        resultado: outcome.result,
        codigo: outcome.statusCode,
      },
    });
    return {
      ok,
      statusCode: outcome.statusCode,
      ms: outcome.ms,
      ...(outcome.result !== 'unavailable'
        ? { name: outcome.name, active: outcome.active }
        : {}),
      ...(outcome.result !== 'accepted' ? { reason: outcome.reason } : {}),
      /** El login respondería 503 (el sistema no contestó bien). */
      unavailable: outcome.result === 'unavailable',
    };
  }

  private toPublic(p: IdentityProvider, secrets: ProviderSecrets) {
    return {
      id: p.id,
      kind: p.kind,
      displayName: p.displayName,
      isActive: p.isActive,
      config: p.config,
      /** Los nombres de las cabeceras secretas guardadas (nunca su valor). */
      secretHeaders: Object.keys(secrets.headers ?? {}),
      updatedAt: p.updatedAt?.toISOString() ?? null,
    };
  }
}
