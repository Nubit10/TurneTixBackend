/**
 * Supertonic 3 (SPEC-53): varias voces naturales en español, en este mismo
 * servidor y sin internet. Lo corre `voz/motor.mjs` en UN proceso aparte que
 * carga el modelo una vez y se queda encendido: así un audio sale en segundos
 * y, si el motor falla, la API no se cae con él.
 *
 * Si el proceso muere se vuelve a encender con el próximo audio; si muere
 * `MAX_FAILURES` veces seguidas sin sacar ninguno, se deja apagado y cada
 * televisor usa su voz.
 */
import { VoiceUnavailable } from './process';
import type {
  Gender,
  Speech,
  SpeechSettings,
  Synthesizer,
} from './voice-engine';

interface Answer {
  ready?: boolean;
  sampleRate?: number;
  id?: number;
  pcm?: Uint8Array;
  error?: boolean;
}

/** Lo que se usa del proceso del motor; se simula en las pruebas. */
export interface MotorProcess {
  send: (job: unknown) => unknown;
  on(event: 'message', listener: (answer: Answer) => void): unknown;
  on(event: 'exit' | 'error', listener: () => void): unknown;
  kill: (signal?: NodeJS.Signals) => unknown;
}

export interface SupertonicOptions {
  launch: () => MotorProcess;
  /** La voz del motor (`F3` o una mezcla) para esos ajustes. */
  styleOf: (settings: SpeechSettings) => string;
  genders: Gender[];
  timeoutMs?: number;
  /** Para el registro, sin textos: llevan nombres de pacientes. */
  onTrouble?: (message: string) => void;
}

interface Pending {
  resolve: (speech: Speech) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** Cubre también la primera carga del modelo en un servidor lento. */
const TIMEOUT_MS = 20_000;
const MAX_FAILURES = 3;

export interface SupertonicSynthesizer extends Synthesizer {
  /** Enciende el motor antes del primer llamado. */
  start: () => void;
  stop: () => void;
}

export function supertonicSynthesizer(
  options: SupertonicOptions,
): SupertonicSynthesizer {
  const pending = new Map<number, Pending>();
  let motor: MotorProcess | null = null;
  let sampleRate = 0;
  let failures = 0;
  let stopped = false;
  let nextId = 1;

  function settle(id: number | undefined): Pending | undefined {
    const job = id === undefined ? undefined : pending.get(id);
    if (!job) return undefined;
    clearTimeout(job.timer);
    pending.delete(id!);
    return job;
  }

  /** Ese proceso ya no sirve: lo que esperaba falla y el próximo audio enciende otro. */
  function lost(which: MotorProcess) {
    if (motor !== which) return;
    motor = null;
    for (const id of [...pending.keys()])
      settle(id)?.reject(new VoiceUnavailable('El motor de voz se apagó.'));
    if (stopped) return;
    failures++;
    options.onTrouble?.(
      failures >= MAX_FAILURES
        ? 'El motor de voz falló varias veces seguidas: queda apagado hasta reiniciar.'
        : 'El motor de voz se apagó: se enciende de nuevo con el próximo audio.',
    );
  }

  function running(): MotorProcess {
    if (motor) return motor;
    const started = options.launch();
    motor = started;
    started.on('message', (answer) => {
      if (answer.ready) {
        sampleRate = answer.sampleRate ?? 0;
        return;
      }
      const job = settle(answer.id);
      if (!job) return;
      if (answer.pcm?.byteLength && !answer.error) {
        failures = 0;
        job.resolve({ pcm: answer.pcm, sampleRate });
      } else
        job.reject(
          new VoiceUnavailable('El motor de voz no pudo generar el audio.'),
        );
    });
    started.on('exit', () => lost(started));
    started.on('error', () => lost(started));
    return started;
  }

  const available = () => !stopped && failures < MAX_FAILURES;

  return {
    available,
    genders: () => [...options.genders],
    voiceOf: (settings) => (available() ? options.styleOf(settings) : null),
    synthesize: (text, settings) =>
      new Promise<Speech>((resolve, reject) => {
        const current = running();
        const id = nextId++;
        const timer = setTimeout(() => {
          // Colgado: se mata y los demás audios piden uno nuevo.
          current.kill('SIGKILL');
          lost(current);
        }, options.timeoutMs ?? TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        current.send({
          id,
          text,
          voice: options.styleOf(settings),
          speed: settings.speed,
        });
      }),
    start: () => void running(),
    stop: () => {
      stopped = true;
      const last = motor;
      if (last) lost(last);
      last?.kill('SIGKILL');
    },
  };
}
