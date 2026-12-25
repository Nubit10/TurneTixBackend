/**
 * Qué texto toca a cada `voice.id`, por negocio (SPEC-23, reglas 2, 3 y 12;
 * monolito `lib/voz/llamados.ts`).
 *
 * La URL del audio lleva SOLO el id (un hash): ni el nombre ni el texto. El
 * texto se apunta aquí, en memoria, en el mismo instante en que se publica el
 * llamado y antes de avisar a los televisores. Si uno igual llega primero, la
 * ruta espera un momento (`wait`).
 *
 * Tope y vencimiento: un llamado se pide en los minutos siguientes o no se
 * pide; guardarlo una jornada entera sería guardar nombres sin motivo.
 */
import type { Gender } from './engine/voice-engine';

export interface RememberedCall {
  text: string;
  speed: number;
  gender: Gender;
  speaker?: string | null;
}

const MAX_PER_BUSINESS = 300;
const TTL_MS = 10 * 60_000;

type Stored = RememberedCall & { expires: number };

interface Waiter {
  resolve: (call: RememberedCall | null) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class VoiceRegistry {
  private calls = new Map<string, Map<string, Stored>>();
  private waiters = new Map<string, Set<Waiter>>();

  constructor(private readonly now: () => number = Date.now) {}

  remember(businessId: string, id: string, call: RememberedCall) {
    const own = this.calls.get(businessId) ?? new Map<string, Stored>();
    this.calls.set(businessId, own);
    own.delete(id);
    own.set(id, { ...call, expires: this.now() + TTL_MS });
    if (own.size > MAX_PER_BUSINESS)
      for (const oldest of own.keys()) {
        own.delete(oldest);
        break;
      }
    const key = `${businessId}|${id}`;
    for (const waiter of [...(this.waiters.get(key) ?? [])])
      this.release(key, waiter, this.read(businessId, id));
  }

  read(businessId: string, id: string): RememberedCall | null {
    const found = this.calls.get(businessId)?.get(id);
    if (!found || found.expires <= this.now()) return null;
    const { text, speed, gender, speaker } = found;
    return { text, speed, gender, speaker };
  }

  /** Como `read`, pero da hasta `maxMs` para que el llamado se apunte. */
  wait(
    businessId: string,
    id: string,
    maxMs: number,
  ): Promise<RememberedCall | null> {
    const found = this.read(businessId, id);
    if (found) return Promise.resolve(found);
    const key = `${businessId}|${id}`;
    return new Promise((resolve) => {
      const waiter: Waiter = {
        resolve,
        timer: setTimeout(() => this.release(key, waiter, null), maxMs),
      };
      const set = this.waiters.get(key) ?? new Set<Waiter>();
      set.add(waiter);
      this.waiters.set(key, set);
    });
  }

  /** Cambio de día: los textos de ayer (con nombres) no se guardan ni un minuto más. */
  clear(businessId: string) {
    this.calls.delete(businessId);
  }

  private release(key: string, waiter: Waiter, call: RememberedCall | null) {
    clearTimeout(waiter.timer);
    const set = this.waiters.get(key);
    set?.delete(waiter);
    if (set?.size === 0) this.waiters.delete(key);
    waiter.resolve(call);
  }
}
