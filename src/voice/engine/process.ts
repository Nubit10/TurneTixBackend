/**
 * Correr un programa externo (Piper, ffmpeg) con entrada por stdin y salida
 * por stdout, sin archivos temporales y con tiempo límite (SPEC-23; monolito
 * `lib/voz/proceso.ts`).
 *
 * El texto entra por stdin, nunca en los argumentos: los argumentos de un
 * proceso los ve cualquiera que liste procesos, y el texto lleva el nombre
 * del paciente.
 *
 * Todo flujo del hijo lleva oyente de 'error': si el hijo sale antes de leer
 * stdin, escribirle da EPIPE, y un 'error' sin oyente tumba Node entero. Aquí
 * es solo el fallo de ESE audio.
 *
 * La promesa no termina hasta que el hijo cierra, ni siquiera al vencer el
 * plazo: así la cola libera su puesto cuando el proceso ya no existe.
 */

/** Sin Piper (no instalado, colgado o falló): el televisor usa su voz. */
export class VoiceUnavailable extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'VoiceUnavailable';
  }
}

export type ErrorListener = (error: Error) => void;

interface ProcessInput {
  end: (content: string | Uint8Array) => void;
  on: (event: 'error', listener: ErrorListener) => unknown;
}

export interface ProcessOutput {
  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
  on(event: 'error', listener: ErrorListener): unknown;
}

/** Lo que se usa del proceso hijo; se simula en las pruebas. */
export interface VoiceProcess {
  stdin: ProcessInput;
  stdout: ProcessOutput;
  on: (
    event: 'close' | 'error',
    listener: (code?: number | null) => void,
  ) => void;
  kill: (signal?: NodeJS.Signals) => boolean;
}

export type Launcher = (bin: string, args: string[]) => VoiceProcess;

export interface Run {
  bin: string;
  args: string[];
  input: string | Uint8Array;
  launch: Launcher;
  timeoutMs: number;
}

/** Lo que tarda un hijo en morir con SIGTERM antes de recibir SIGKILL. */
const SIGTERM_GRACE_MS = 500;

interface Outcome {
  expired: boolean;
  failed: boolean;
  closed: boolean;
}

function killGently(child: VoiceProcess, outcome: Outcome) {
  outcome.expired = true;
  child.kill('SIGTERM');
  setTimeout(() => {
    if (!outcome.closed) child.kill('SIGKILL');
  }, SIGTERM_GRACE_MS).unref?.();
}

/** Lo que el proceso escribió en stdout; lo mata si se pasa del límite. */
export function runProcess({
  bin,
  args,
  input,
  launch,
  timeoutMs,
}: Run): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const outcome: Outcome = { expired: false, failed: false, closed: false };
    let child: VoiceProcess;
    try {
      child = launch(bin, args);
    } catch {
      reject(new VoiceUnavailable(`${bin} no se pudo iniciar.`));
      return;
    }
    const timer = setTimeout(() => killGently(child, outcome), timeoutMs);
    const finish = (code?: number | null) => {
      if (outcome.closed) return;
      outcome.closed = true;
      clearTimeout(timer);
      const ok =
        code === 0 && chunks.length > 0 && !outcome.failed && !outcome.expired;
      if (ok) resolve(Buffer.concat(chunks));
      else
        reject(
          new VoiceUnavailable(
            outcome.expired
              ? `${bin} tardó demasiado.`
              : `${bin} no pudo generar el audio.`,
          ),
        );
    };
    const fail = () => (outcome.failed = true);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => finish(null));
    child.on('close', finish);
    child.stdin.end(input);
  });
}
