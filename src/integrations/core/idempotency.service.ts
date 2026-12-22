import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { LessThan, Repository } from 'typeorm';
import { IntegrationRequest } from '../entities/integration-request.entity';

export const IDEMPOTENCY_HOURS = 24;

export const fingerprintOf = (type: string, data: unknown) =>
  createHash('sha256')
    .update(`${type}\n${stableJson(data)}`)
    .digest('hex');

/** JSON con las llaves ordenadas: el mismo contenido da la misma huella. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`,
      )
      .join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** La respuesta guardada de un `id` / `Idempotency-Key` (regla 4). */
@Injectable()
export class IdempotencyService {
  constructor(
    @InjectRepository(IntegrationRequest)
    private readonly repo: Repository<IntegrationRequest>,
  ) {}

  async find(integrationId: string, key: string) {
    const found = await this.repo.findOneBy({ integrationId, key });
    if (!found) return null;
    const age = Date.now() - found.createdAt.getTime();
    return age > IDEMPOTENCY_HOURS * 3_600_000 ? null : found;
  }

  async save(
    integrationId: string,
    key: string,
    fingerprint: string,
    statusCode: number,
    response: unknown,
  ) {
    await this.repo
      .createQueryBuilder()
      .insert()
      .into(IntegrationRequest)
      .values({
        integrationId,
        key,
        fingerprint,
        statusCode,
        response: response as object,
      })
      .orUpdate(
        ['fingerprint', 'statusCode', 'response', 'createdAt'],
        ['integrationId', 'key'],
      )
      .execute();
  }

  purge() {
    return this.repo.delete({
      createdAt: LessThan(new Date(Date.now() - IDEMPOTENCY_HOURS * 3_600_000)),
    });
  }
}
