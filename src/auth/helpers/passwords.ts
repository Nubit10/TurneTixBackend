import { ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';

/**
 * Coste 12, como el monolito (`lib/usuarios/contrasenas.ts`): encarece cada
 * intento de fuerza bruta sobre cuentas con acceso a datos de pacientes.
 */
const COST = 12;

/**
 * Comprobar una contraseña ocupa un cuarto de segundo uno de los 4 hilos con los
 * que Node también lee el disco y busca direcciones. Una avalancha de ingresos
 * los llenaba y frenaba lo demás (SPEC-57): van de a tres, y los que llegan
 * cuando ya hay demasiados esperando reciben 503 en el acto.
 */
const AT_ONCE = 3;
const MAX_WAITING = 150;
let running = 0;
const waiting: Array<() => void> = [];

async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) {
    if (waiting.length >= MAX_WAITING)
      throw new ServiceUnavailableException(
        'Hay demasiadas personas entrando a la vez. Vuelve a intentarlo en unos segundos.',
      );
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else running += 1;
  try {
    return await job();
  } finally {
    // El lugar pasa directo al siguiente: `running` no cambia.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

export function hashPassword(password: string): Promise<string> {
  return inTurn(() => bcrypt.hash(password, COST));
}

export function comparePassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return inTurn(() => bcrypt.compare(password, hash));
}

/**
 * Hash de relleno: se compara contra él cuando la cuenta no existe, para que
 * el tiempo de respuesta no delate si el usuario existe.
 */
export const DUMMY_HASH = bcrypt.hashSync('relleno-para-igualar-tiempos', COST);
