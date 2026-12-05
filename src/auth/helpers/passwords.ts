import * as bcrypt from 'bcrypt';

/**
 * Coste 12, como el monolito (`lib/usuarios/contrasenas.ts`): encarece cada
 * intento de fuerza bruta sobre cuentas con acceso a datos de pacientes.
 */
const COST = 12;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export function comparePassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/**
 * Hash de relleno: se compara contra él cuando la cuenta no existe, para que
 * el tiempo de respuesta no delate si el usuario existe.
 */
export const DUMMY_HASH = bcrypt.hashSync('relleno-para-igualar-tiempos', COST);
