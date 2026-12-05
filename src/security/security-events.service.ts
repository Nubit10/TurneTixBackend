import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SecurityEvent } from './entities/security-event.entity';
import { detailWithoutSecrets, shouldSaveEvent } from './helpers/saved-events';
import {
  SecurityEventEntry,
  SecurityEventNote,
  SecurityEventSignature,
} from './interfaces/security-events';

/**
 * Registro de actividad (monolito: `lib/seguridad/registro.ts` y
 * `guardar-evento.ts`).
 *
 * - Los fallos se escriben en el log; en la base solo la lista blanca.
 * - NUNCA TUMBA LA ACCIÓN QUE AUDITA: llega cuando la acción ya quedó hecha;
 *   responder error haría que el funcionario la repitiera.
 * - No entra en la transacción de quien llama: usa su propio repositorio.
 * - Hay que esperarla (`await`).
 */
@Injectable()
export class SecurityEventsService {
  private readonly logger = new Logger('Seguridad');

  constructor(
    @InjectRepository(SecurityEvent)
    private readonly eventRepository: Repository<SecurityEvent>,
  ) {}

  async record(entry: SecurityEventEntry): Promise<void> {
    if (!entry.success) this.warnFailure(entry);
    if (shouldSaveEvent(entry)) await this.saveWithoutFailing(entry);
  }

  /** Varios apuntes de UNA misma acción: la firma se pone una sola vez. */
  async recordMany(
    notes: SecurityEventNote[],
    signature: SecurityEventSignature,
  ): Promise<void> {
    for (const note of notes) await this.record({ ...note, ...signature });
  }

  private async saveWithoutFailing(entry: SecurityEventEntry) {
    try {
      const detail = detailWithoutSecrets(entry.detail);
      const event = this.eventRepository.create({
        businessId: entry.businessId,
        type: entry.type,
        success: entry.success,
        userId: entry.userId ?? null,
        userName: entry.userName ?? null,
        identifier: entry.identifier ?? null,
        ip: entry.ip ?? null,
        // Ida y vuelta por JSON: quita los `undefined` y deja datos planos.
        detail: detail
          ? (JSON.parse(JSON.stringify(detail)) as Record<string, unknown>)
          : null,
      });
      await this.eventRepository.save(event);
    } catch (error) {
      this.logger.error(
        `La acción quedó hecha pero no se pudo guardar el evento ${entry.type}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private warnFailure(entry: SecurityEventEntry) {
    this.logger.warn(
      `${entry.type} ${JSON.stringify({
        businessId: entry.businessId,
        identifier: entry.identifier,
        ip: entry.ip,
        ...detailWithoutSecrets(entry.detail),
      })}`,
    );
  }
}
