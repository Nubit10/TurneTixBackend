import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RateLimiter } from './helpers/rate-limiter';
import { TooManyRequests } from './helpers/request-throttle';

/**
 * Freno de las consultas caras (monolito: `lib/seguridad/freno-consultas.ts`):
 * las únicas que leen o escriben miles de filas de una vez. Tres capas:
 *   1. Por usuario.
 *   2. Por IP, amplio (todo el hospital comparte una IP).
 *   3. Un techo global de consultas pesadas a la vez: la que no cabe recibe
 *      503 en el acto, sin cola (una cola solo retrasa el problema).
 *
 * `historico` y `estadisticas` no se portan: están fuera de la migración.
 */
export type HeavyQuery = 'import' | 'purge_preview' | 'purge';

interface Limit {
  perUser: number;
  perOrigin: number;
  windowMs: number;
}

const ONE_MINUTE = 60_000;

/** Importar y purgar se hacen una vez al día. Vista previa y purga, cupos separados. */
export const HEAVY_QUERY_LIMITS: Record<HeavyQuery, Limit> = {
  import: { perUser: 20, perOrigin: 60, windowMs: 10 * ONE_MINUTE },
  purge_preview: { perUser: 60, perOrigin: 300, windowMs: 10 * ONE_MINUTE },
  purge: { perUser: 10, perOrigin: 30, windowMs: 10 * ONE_MINUTE },
};

const DEFAULT_MAX_AT_ONCE = 4;

const minutesOf = (ms: number) => {
  const minutes = Math.max(1, Math.ceil(ms / ONE_MINUTE));
  return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
};

@Injectable()
export class HeavyQueriesService {
  private running = 0;
  private readonly maxAtOnce: number;

  constructor(
    private readonly limiter: RateLimiter,
    configService: ConfigService,
  ) {
    const declared = Number(configService.get<string>('MAX_HEAVY_QUERIES'));
    this.maxAtOnce =
      Number.isInteger(declared) && declared > 0
        ? declared
        : DEFAULT_MAX_AT_ONCE;
  }

  /** Frena por usuario e IP y corre la consulta dentro del techo global. */
  async run<T>(
    type: HeavyQuery,
    who: { userId: string; ip: string | null },
    query: () => Promise<T>,
  ): Promise<T> {
    this.brake(type, who);
    if (this.running >= this.maxAtOnce) {
      throw new ServiceUnavailableException(
        'El servidor está generando otros informes en este momento. Vuelve a intentarlo en unos segundos.',
      );
    }
    this.running += 1;
    try {
      return await query();
    } finally {
      this.running -= 1;
    }
  }

  private brake(type: HeavyQuery, who: { userId: string; ip: string | null }) {
    const { perUser, perOrigin, windowMs } = HEAVY_QUERY_LIMITS[type];
    const exceeded = (action: string, key: string, limit: number) =>
      !this.limiter.hit(action, key, limit, windowMs).allowed;

    if (
      (who.ip && exceeded(`${type}_ip`, who.ip, perOrigin)) ||
      exceeded(`${type}_user`, who.userId, perUser)
    ) {
      throw new TooManyRequests(
        `Se hicieron demasiadas consultas de este tipo en poco tiempo. Espera como mucho ${minutesOf(windowMs)} y vuelve a intentarlo.`,
      );
    }
  }
}
