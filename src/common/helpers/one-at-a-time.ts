import type { DataSource } from 'typeorm';

/** Un número por tarea; solo tiene que ser distinto de los demás. */
export const STARTUP_LOCKS = {
  integrationTriggers: 5701,
  plans: 5702,
} as const;

/**
 * UNA COPIA DE LA API A LA VEZ (SPEC-57). Al actualizar sin cortar el servicio
 * hay dos procesos arrancando juntos; los dos instalaban los disparadores y uno
 * moría con «tuple concurrently updated», o quedaban los planes repetidos. El
 * candado es de la base y se suelta solo al terminar, también si algo falla.
 */
export async function oneAtATime<T>(
  dataSource: DataSource,
  lock: number,
  work: () => Promise<T>,
): Promise<T> {
  return dataSource.transaction(async (manager) => {
    await manager.query('SELECT pg_advisory_xact_lock($1)', [lock]);
    return work();
  });
}
