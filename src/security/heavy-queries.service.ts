import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InFlight } from './helpers/in-flight';
import { networkOf } from './helpers/network-of';
import { RateLimiter } from './helpers/rate-limiter';
import { TooManyRequests } from './helpers/request-throttle';

/**
 * Freno de las consultas caras (monolito: `lib/seguridad/freno-consultas.ts`):
 * las únicas que leen o escriben miles de filas de una vez. Tres capas:
 *   1. Por usuario.
 *   2. Por IP, amplio (todo el hospital comparte una IP).
 *   3. Un techo global de consultas pesadas a la vez: la que no cabe recibe
 *      503 en el acto, sin cola (una cola solo retrasa el problema). Una sola
 *      persona ocupa la mitad como mucho: no deja a las demás sin informes.
 *
 * `history` es el Historial y los Reportes (SPEC-27), con un solo cupo;
 * `statistics`, las Estadísticas (SPEC-29), con los cupos del monolito.
 */
export type HeavyQuery =
  | 'history'
  | 'statistics'
  | 'import'
  | 'import_preview'
  | 'purge_preview'
  | 'purge';

interface Limit {
  perUser: number;
  perOrigin: number;
  windowMs: number;
}

const ONE_MINUTE = 60_000;

/** Importar y purgar se hacen una vez al día. Vista previa y purga, cupos separados. */
export const HEAVY_QUERY_LIMITS: Record<HeavyQuery, Limit> = {
  // La pantalla recarga al mover un filtro: dos por segundo es mucho.
  history: { perUser: 120, perOrigin: 1200, windowMs: ONE_MINUTE },
  statistics: { perUser: 60, perOrigin: 600, windowMs: ONE_MINUTE },
  import: { perUser: 20, perOrigin: 60, windowMs: 10 * ONE_MINUTE },
  // Configurar un formato (SPEC-49): se corrige una columna y se vuelve a mirar.
  import_preview: { perUser: 60, perOrigin: 120, windowMs: 10 * ONE_MINUTE },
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
  private readonly byUser = new InFlight();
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
    /** Si se da, el 429 lleva `Retry-After` (SPEC-27). */
    response?: { setHeader(name: string, value: string): unknown },
  ): Promise<T> {
    this.brake(type, who, response);
    if (
      this.running >= this.maxAtOnce ||
      this.byUser.of(who.userId) >= Math.max(1, Math.ceil(this.maxAtOnce / 2))
    ) {
      throw new ServiceUnavailableException(
        'El servidor está generando otros informes en este momento. Vuelve a intentarlo en unos segundos.',
      );
    }
    this.running += 1;
    try {
      return await this.byUser.run(who.userId, query);
    } finally {
      this.running -= 1;
    }
  }

  private brake(
    type: HeavyQuery,
    who: { userId: string; ip: string | null },
    response?: { setHeader(name: string, value: string): unknown },
  ) {
    const { perUser, perOrigin, windowMs } = HEAVY_QUERY_LIMITS[type];
    // Como antes: si la IP ya se pasó, no se le cuenta al usuario.
    let hit = who.ip
      ? this.limiter.hit(
          `${type}_ip`,
          networkOf(who.ip) ?? who.ip,
          perOrigin,
          windowMs,
        )
      : null;
    if (!hit || hit.allowed)
      hit = this.limiter.hit(`${type}_user`, who.userId, perUser, windowMs);
    if (hit.allowed) return;
    response?.setHeader(
      'Retry-After',
      String(Math.max(1, hit.retryAfterSeconds)),
    );
    throw new TooManyRequests(
      `Se hicieron demasiadas consultas de este tipo en poco tiempo. Espera como mucho ${minutesOf(windowMs)} y vuelve a intentarlo.`,
    );
  }
}
