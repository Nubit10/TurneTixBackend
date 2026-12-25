/**
 * Cuántos intentos de una misma clave se están comprobando AHORA (SPEC-57).
 *
 * Los frenos cuentan el fallo cuando la comprobación termina. Mil intentos
 * mandados a la vez pasaban todos el freno antes del primer fallo: con esto,
 * los que no caben esperan su turno.
 */
export class InFlight {
  private readonly counts = new Map<string, number>();

  of(key: string): number {
    return this.counts.get(key) ?? 0;
  }

  async run<T>(key: string, job: () => Promise<T>): Promise<T> {
    this.counts.set(key, this.of(key) + 1);
    try {
      return await job();
    } finally {
      const left = this.of(key) - 1;
      if (left > 0) this.counts.set(key, left);
      else this.counts.delete(key);
    }
  }
}
