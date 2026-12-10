/**
 * EL HUB EN MEMORIA (SPEC-18; monolito: `lib/realtime/hub.ts`). Un solo
 * proceso; por negocio: sus oyentes, su numeración y sus últimos eventos.
 *
 * Cada evento sale con su marca `<boot>.<n>` (el `id:` del SSE). Con ella,
 * quien reconecta recibe solo lo que se perdió y no relee todo. Publicar es
 * síncrono: entre reenviar lo perdido y suscribirse no se cuela nada.
 */
import type { RealtimeEvent } from '../interfaces/realtime-event';

/** Eventos guardados por negocio para reenviar a quien reconecta. */
export const KEPT_EVENTS = 200;
/** Más viejo que esto no se reenvía: haría sonar llamados de hace rato. */
export const RESENDABLE_MS = 2 * 60_000;

export interface MarkedEvent {
  mark: string;
  event: RealtimeEvent;
}

export type HubListener = (event: RealtimeEvent, mark: string) => void;

interface Kept extends MarkedEvent {
  n: number;
  at: number;
}

interface BusinessLog {
  n: number;
  recent: Kept[];
}

export class RealtimeHub {
  /** Identifica a ESTE proceso: una marca de antes de un reinicio no sirve. */
  readonly boot = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  private readonly logs = new Map<string, BusinessLog>();
  private readonly listeners = new Map<string, Set<HubListener>>();

  constructor(
    private readonly onListenerError: (e: unknown) => void = () => {},
  ) {}

  publish(businessId: string, event: RealtimeEvent, now = Date.now()): string {
    const log = this.logs.get(businessId) ?? { n: 0, recent: [] };
    this.logs.set(businessId, log);
    log.n += 1;
    const mark = `${this.boot}.${log.n}`;
    log.recent.push({ n: log.n, mark, event, at: now });
    if (log.recent.length > KEPT_EVENTS) log.recent.shift();
    for (const listener of [...(this.listeners.get(businessId) ?? [])]) {
      try {
        listener(event, mark);
      } catch (error) {
        // Una conexión rota no le quita el aviso a las demás.
        this.onListenerError(error);
      }
    }
    return mark;
  }

  subscribe(businessId: string, listener: HubListener): () => void {
    const set = this.listeners.get(businessId) ?? new Set<HubListener>();
    set.add(listener);
    this.listeners.set(businessId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(businessId);
    };
  }

  /** La marca del último evento del negocio (`<boot>.0` si aún no hay). */
  latest(businessId: string): string {
    return `${this.boot}.${this.logs.get(businessId)?.n ?? 0}`;
  }

  /** Negocios con al menos una conexión abierta. */
  businessesListening(): string[] {
    return [...this.listeners.keys()];
  }

  /**
   * Lo que se perdió quien vio por última vez `mark`, en orden. `null` si no
   * se puede garantizar que esté completo (otro proceso, marca rara,
   * descartados o demasiado viejos): entonces relee todo. `[]`: nada perdido.
   */
  since(
    businessId: string,
    mark: string | null | undefined,
    now = Date.now(),
  ): MarkedEvent[] | null {
    if (!mark) return null;
    const [boot, text] = mark.split('.');
    const seen = Number(text);
    const log = this.logs.get(businessId) ?? { n: 0, recent: [] };
    if (boot !== this.boot || !/^\d+$/.test(text ?? '') || seen > log.n)
      return null;
    if (seen === log.n) return [];
    const first = log.recent[0];
    if (!first || first.n > seen + 1) return null;
    const missed = log.recent.filter((k) => k.n > seen);
    if (missed.some((k) => now - k.at > RESENDABLE_MS)) return null;
    return missed.map(({ mark: m, event }) => ({ mark: m, event }));
  }
}
