/**
 * Cuántos audios se generan a la vez y en qué orden entran (SPEC-23, regla 5;
 * monolito `lib/voz/turnero.ts`).
 *
 *   - `call`: un televisor espera ese audio AHORA. Entra primero siempre.
 *   - `listen`: "Escuchar" en Ajustes (SPEC-53). Ocupa el puesto de un `warm`,
 *     pero pasa antes que ellos: hay alguien esperando oírlo.
 *   - `warm`: el audio de quien espera en la sala, por si lo llaman. Usa
 *     como mucho `max - 1` puestos (siempre queda uno para un llamado) y no
 *     entra mientras un llamado corre o espera: una síntesis a la par le
 *     quita CPU.
 *
 * Un `warm` que aún espera puede subir a `call` (`dispatch` tras cambiar su
 * ficha): el médico llamó justo a ese paciente.
 */
export type Priority = 'call' | 'listen' | 'warm';

export class DiscardedJob extends Error {
  constructor() {
    super('El trabajo de voz se descartó antes de empezar.');
    this.name = 'DiscardedJob';
  }
}

export interface Ticket {
  priority: Priority;
  /** El negocio: al cambiar su día se descartan sus `warm` en espera. */
  tag: string;
}

interface Waiting {
  ticket: Ticket;
  go: () => void;
  discard: () => void;
}

export class VoiceQueue {
  private waiting: Waiting[] = [];
  private inUse = 0;
  private warmInUse = 0;
  private readonly maxWarm: number;

  constructor(private readonly max: number) {
    this.maxWarm = Math.max(1, max - 1);
  }

  async withTurn<T>(ticket: Ticket, task: () => Promise<T>): Promise<T> {
    const entered = await this.waitTurn(ticket);
    try {
      return await task();
    } finally {
      this.leave(entered);
    }
  }

  dispatch() {
    for (let next = this.next(); next; next = this.next()) this.enter(next);
  }

  /** Los `warm` de ese negocio que aún no empezaron (cambio de día). */
  discardWarm(tag: string) {
    const out = (w: Waiting) =>
      w.ticket.priority === 'warm' && w.ticket.tag === tag;
    const discarded = this.waiting.filter(out);
    this.waiting = this.waiting.filter((w) => !out(w));
    discarded.forEach((w) => w.discard());
  }

  get running() {
    return this.inUse;
  }

  private waitTurn(ticket: Ticket): Promise<Priority> {
    return new Promise((resolve, reject) => {
      this.waiting.push({
        ticket,
        go: () => resolve(ticket.priority),
        discard: () => reject(new DiscardedJob()),
      });
      this.dispatch();
    });
  }

  private next(): Waiting | undefined {
    if (this.inUse >= this.max) return undefined;
    const call = this.waiting.find((w) => w.ticket.priority === 'call');
    if (call || !this.warmFits()) return call;
    return (
      this.waiting.find((w) => w.ticket.priority === 'listen') ??
      this.waiting[0]
    );
  }

  private warmFits(): boolean {
    return this.warmInUse < this.maxWarm && this.inUse === this.warmInUse;
  }

  private enter(w: Waiting) {
    this.waiting = this.waiting.filter((other) => other !== w);
    this.inUse++;
    if (w.ticket.priority !== 'call') this.warmInUse++;
    w.go();
  }

  private leave(entered: Priority) {
    this.inUse--;
    if (entered !== 'call') this.warmInUse--;
    this.dispatch();
  }
}
