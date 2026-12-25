import { HttpException, HttpStatus } from '@nestjs/common';
import { RateLimiter } from '../../security/helpers/rate-limiter';

const ACTION = 'own_password';
const FAILURES = 8;
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Los intentos de la contraseña ACTUAL al cambiarla (SPEC-57). Quien encuentra
 * una sesión abierta podía probar contraseñas sin que nada lo frenara, y con la
 * correcta quedarse con la cuenta.
 */
export class OwnPasswordBrake {
  constructor(private readonly limiter: RateLimiter) {}

  /** Lanza 429 si esa persona ya falló demasiado. */
  check(userId: string) {
    if (this.limiter.isOverFailures(ACTION, userId, FAILURES))
      throw new HttpException(
        'Escribiste mal la contraseña actual muchas veces. Espera unos minutos (como máximo 15) y vuelve a intentarlo.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  failed(userId: string) {
    this.limiter.addFailure(ACTION, userId, WINDOW_MS);
  }

  succeeded(userId: string) {
    this.limiter.clear(ACTION, userId);
  }
}
