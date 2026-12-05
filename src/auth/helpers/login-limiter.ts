import { RateLimiter } from '../../security/helpers/rate-limiter';

/**
 * Freno a los intentos de inicio de sesión. Portado de
 * `lib/seguridad/limite-ingreso.ts` del monolito: se cuentan SOLO fallos, por
 * capas, en ventanas de 15 minutos:
 *
 *   1. Cuenta + origen (8): quien prueba contraseñas contra una cuenta la deja
 *      en espera desde ESA IP, sin bloquear al dueño que entra desde otra.
 *   2. Cuenta (50): ataque repartido entre muchas IP.
 *   3. IP (300): quien prueba cientos de cuentas desde un mismo origen.
 *
 * El acierto borra los fallos de ESA cuenta, nunca los del origen. Usa el
 * limitador común de `SecurityModule` (SPEC-03).
 */
export const FAILS_PER_ACCOUNT_AND_ORIGIN = 8;
export const FAILS_PER_ACCOUNT = 50;
export const FAILS_PER_ORIGIN = 300;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export type LoginBrake = 'allowed' | 'account_on_hold' | 'origin_on_hold';

const BY_ORIGIN = 'login_ip';
const BY_ACCOUNT_AND_ORIGIN = 'login_account_ip';
const BY_ACCOUNT = 'login_account';

export class LoginLimiter {
  constructor(private readonly limiter: RateLimiter) {}

  /** Si se puede comprobar la contraseña. NO cuenta nada. */
  check(account: string, ip: string | null): LoginBrake {
    if (ip && this.limiter.isOverFailures(BY_ORIGIN, ip, FAILS_PER_ORIGIN))
      return 'origin_on_hold';
    if (
      ip &&
      this.limiter.isOverFailures(
        BY_ACCOUNT_AND_ORIGIN,
        `${account}|${ip}`,
        FAILS_PER_ACCOUNT_AND_ORIGIN,
      )
    ) {
      return 'account_on_hold';
    }
    return this.limiter.isOverFailures(BY_ACCOUNT, account, FAILS_PER_ACCOUNT)
      ? 'account_on_hold'
      : 'allowed';
  }

  recordFailure(account: string, ip: string | null) {
    if (ip) {
      this.limiter.addFailure(BY_ORIGIN, ip, LOGIN_WINDOW_MS);
      this.limiter.addFailure(
        BY_ACCOUNT_AND_ORIGIN,
        `${account}|${ip}`,
        LOGIN_WINDOW_MS,
      );
    }
    this.limiter.addFailure(BY_ACCOUNT, account, LOGIN_WINDOW_MS);
  }

  recordSuccess(account: string, ip: string | null) {
    if (ip) this.limiter.clear(BY_ACCOUNT_AND_ORIGIN, `${account}|${ip}`);
    this.limiter.clear(BY_ACCOUNT, account);
  }
}
