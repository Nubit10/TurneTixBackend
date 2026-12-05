import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  decryptWith,
  deriveKey,
  encryptWith,
  fingerprintWith,
} from './helpers/secrets';

/**
 * Cifrado y huellas con la clave del servidor: `SECRETS_KEY` (para poder
 * rotarla sin tocar las sesiones) o, si falta, `JWT_SECRET`.
 */
@Injectable()
export class SecretsService {
  private readonly logger = new Logger(SecretsService.name);
  private readonly key: Buffer | null;

  constructor(configService: ConfigService) {
    const secret =
      configService.get<string>('SECRETS_KEY') ||
      configService.get<string>('JWT_SECRET');
    this.key = secret ? deriveKey(secret) : null;
  }

  encrypt(text: string): string {
    return encryptWith(this.requireKey(), text);
  }

  /**
   * Para lo que es una comodidad (la copia recuperable de un enlace): sin
   * clave devuelve `null` y avisa, en vez de impedir el trabajo de verdad.
   */
  encryptIfPossible(text: string): string | null {
    try {
      return this.encrypt(text);
    } catch (error) {
      this.logger.error(
        'No se pudo cifrar el secreto: se guarda sin copia recuperable. Revisa SECRETS_KEY.',
        error instanceof Error ? error.stack : String(error),
      );
      return null;
    }
  }

  decrypt(stored: string): string | null {
    return this.key ? decryptWith(this.key, stored) : null;
  }

  fingerprint(text: string): string {
    return fingerprintWith(this.requireKey(), text);
  }

  private requireKey(): Buffer {
    if (!this.key)
      throw new Error('Falta SECRETS_KEY (o JWT_SECRET) para cifrar secretos.');
    return this.key;
  }
}
