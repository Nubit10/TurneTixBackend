/**
 * LA CACHÉ DE LA FOTO (SPEC-19, regla 14; monolito: la caché de
 * `estadoPantalla`). Por negocio y de vida corta: una ráfaga de pedidos baja a
 * la base una vez, y los pedidos simultáneos comparten la consulta en vuelo.
 *
 * `invalidate` la tira en el acto. Si una consulta estaba en vuelo cuando se
 * tiró, su resultado se entrega a quien esperaba pero NO se guarda: podría
 * ser de antes del cambio. Una consulta fallida tampoco se guarda.
 */
export const PHOTO_TTL_MS = 1500;

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export class PhotoCache<T> {
  private readonly saved = new Map<string, Entry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  /** Sube con cada `invalidate`: lo que salió antes ya no se guarda. */
  private readonly generation = new Map<string, number>();

  constructor(
    private readonly ttlMs = PHOTO_TTL_MS,
    private readonly clock: () => number = Date.now,
  ) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const entry = this.saved.get(key);
    if (entry && entry.expiresAt > this.clock())
      return Promise.resolve(entry.value);
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const startedAt = this.generation.get(key) ?? 0;
    const promise = load()
      .then((value) => {
        if ((this.generation.get(key) ?? 0) === startedAt)
          this.saved.set(key, { value, expiresAt: this.clock() + this.ttlMs });
        return value;
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    return promise;
  }

  invalidate(key: string): void {
    this.saved.delete(key);
    this.inFlight.delete(key);
    this.generation.set(key, (this.generation.get(key) ?? 0) + 1);
  }
}
