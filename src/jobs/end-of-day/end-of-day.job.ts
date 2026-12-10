import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { EndOfDayService } from './end-of-day.service';

/** Candado de PostgreSQL para que solo una instancia del API barra. */
const SWEEP_LOCK = 'tickets:end-of-day-sweep';

/**
 * Encendido solo en producción (salvo `END_OF_DAY_SWEEP=0`) o con
 * `END_OF_DAY_SWEEP=1`: un `.env` de desarrollo que apunte a otra base no
 * cierra turnos de verdad (SPEC-16 regla 9, como `mundos-del-barrido.ts`).
 */
export function sweepEnabled(env: { stage?: string; sweep?: string }): boolean {
  if (env.sweep === '0') return false;
  return env.sweep === '1' || env.stage === 'prod';
}

/** Cada minuto, sin amontonar vueltas (SPEC-16). */
@Injectable()
export class EndOfDayJob implements OnApplicationBootstrap {
  private readonly logger = new Logger(EndOfDayJob.name);
  private readonly enabled: boolean;
  private running = false;

  constructor(
    private readonly sweeper: EndOfDayService,
    private readonly dataSource: DataSource,
    config: ConfigService,
  ) {
    this.enabled = sweepEnabled({
      stage: config.get<string>('STAGE'),
      sweep: config.get<string>('END_OF_DAY_SWEEP'),
    });
  }

  onApplicationBootstrap() {
    this.logger.log(
      this.enabled
        ? 'Cierre de turnos abiertos por fin de jornada: encendido (cada minuto).'
        : 'Cierre de turnos abiertos por fin de jornada: apagado (END_OF_DAY_SWEEP=1 para encenderlo).',
    );
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (!this.enabled || this.running) return;
    this.running = true;
    const runner = this.dataSource.createQueryRunner();
    try {
      await runner.connect();
      const rows = (await runner.query(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS ok',
        [SWEEP_LOCK],
      )) as { ok: boolean }[];
      const ok = rows[0]?.ok === true;
      // Otra instancia ya está barriendo: esta vuelta no hace nada.
      if (!ok) return;
      try {
        await this.sweeper.sweep();
      } finally {
        await runner.query('SELECT pg_advisory_unlock(hashtext($1))', [
          SWEEP_LOCK,
        ]);
      }
    } catch (error) {
      this.logger.error(
        'No se pudieron cerrar los turnos abiertos; se reintenta en un minuto.',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      await runner.release();
      this.running = false;
    }
  }
}
