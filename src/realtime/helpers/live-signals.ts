/**
 * LO QUE PASA AHORA Y NO SE GUARDA (SPEC-59): quién tiene Turnetix abierto y
 * quién está escribiendo en el soporte. No se numera ni se reenvía como los
 * avisos del hub: a quien reconecta no le sirve saber quién escribía hace un
 * minuto, y no le quita su sitio a un llamado perdido.
 */
import type { LiveSignal } from '../interfaces/realtime-event';

/**
 * Lo que se espera antes de dar a alguien por desconectado: el canal se cierra
 * solo cada pocos minutos y vuelve en un segundo.
 */
export const PRESENCE_GRACE_MS = 10_000;

export interface SignalListener {
  /** De quién es esta conexión (`personKey`, o el soporte). */
  person: string;
  hears: (signal: LiveSignal) => boolean;
  send: (signal: LiveSignal) => void;
}

export class LiveSignals {
  private readonly channels = new Map<string, Set<SignalListener>>();
  private readonly connections = new Map<string, number>();
  private readonly leaving = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly onPresence: (person: string, online: boolean) => void,
  ) {}

  /** Devuelve cómo salir. */
  join(channel: string, listener: SignalListener): () => void {
    const set = this.channels.get(channel) ?? new Set<SignalListener>();
    set.add(listener);
    this.channels.set(channel, set);
    this.enter(listener.person);
    return () => {
      if (!set.delete(listener)) return;
      if (set.size === 0) this.channels.delete(channel);
      this.leave(listener.person);
    };
  }

  send(channel: string, signal: LiveSignal): void {
    for (const listener of [...(this.channels.get(channel) ?? [])])
      if (listener.hears(signal)) listener.send(signal);
  }

  /** Los canales con alguien escuchando. */
  listening(): string[] {
    return [...this.channels.keys()];
  }

  isOnline(person: string): boolean {
    return this.connections.has(person) || this.leaving.has(person);
  }

  stop(): void {
    for (const timer of this.leaving.values()) clearTimeout(timer);
    this.leaving.clear();
  }

  private enter(person: string) {
    const wasOnline = this.isOnline(person);
    clearTimeout(this.leaving.get(person));
    this.leaving.delete(person);
    this.connections.set(person, (this.connections.get(person) ?? 0) + 1);
    if (!wasOnline) this.onPresence(person, true);
  }

  private leave(person: string) {
    const rest = (this.connections.get(person) ?? 1) - 1;
    if (rest > 0) {
      this.connections.set(person, rest);
      return;
    }
    this.connections.delete(person);
    const timer = setTimeout(() => {
      this.leaving.delete(person);
      this.onPresence(person, false);
    }, PRESENCE_GRACE_MS);
    timer.unref?.();
    this.leaving.set(person, timer);
  }
}
