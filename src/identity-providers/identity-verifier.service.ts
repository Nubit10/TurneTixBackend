import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SecretsService } from '../security/secrets.service';
import { IdentityProvider } from './entities/identity-provider.entity';
import { httpLogin, type LoginOutcome } from './helpers/http-login';
import type { ProviderSecrets } from './helpers/provider-config';

export type Verification =
  /** El negocio no tiene proveedor configurado. */
  | { kind: 'missing' }
  /** Tiene, pero está apagado: nadie valida afuera. */
  | { kind: 'off'; displayName: string }
  | { kind: 'checked'; displayName: string; outcome: LoginOutcome };

/**
 * Valida usuario y contraseña contra el sistema del negocio (SPEC-33). Vive
 * en `AuthModule` (lo usa el login) sin depender de los guardas: el panel
 * (`IdentityProvidersModule`) lo importa de ahí.
 */
@Injectable()
export class IdentityVerifierService {
  constructor(
    @InjectRepository(IdentityProvider)
    private readonly repo: Repository<IdentityProvider>,
    private readonly secrets: SecretsService,
    private readonly config: ConfigService,
  ) {}

  get dev() {
    return this.config.get<string>('STAGE') === 'dev';
  }

  findOf(businessId: string) {
    return this.repo.findOneBy({ businessId });
  }

  async secretsOf(id: string): Promise<ProviderSecrets> {
    const row = await this.repo
      .createQueryBuilder('p')
      .addSelect('p.secretsEncrypted')
      .where('p.id = :id', { id })
      .getOne();
    const raw = row ? this.secrets.decrypt(row.secretsEncrypted) : null;
    try {
      return raw ? (JSON.parse(raw) as ProviderSecrets) : {};
    } catch {
      return {};
    }
  }

  /** Una llamada al proveedor, encendido o no (la usa también "Probar"). */
  async call(
    provider: IdentityProvider,
    username: string,
    password: string,
  ): Promise<LoginOutcome> {
    return httpLogin(
      provider.config,
      await this.secretsOf(provider.id),
      { username, password },
      this.dev,
    );
  }

  /** Lo que usa el login: respeta el interruptor del proveedor. */
  async verify(
    businessId: string,
    username: string,
    password: string,
  ): Promise<Verification> {
    const provider = await this.findOf(businessId);
    if (!provider) return { kind: 'missing' };
    if (!provider.isActive)
      return { kind: 'off', displayName: provider.displayName };
    return {
      kind: 'checked',
      displayName: provider.displayName,
      outcome: await this.call(provider, username, password),
    };
  }
}
