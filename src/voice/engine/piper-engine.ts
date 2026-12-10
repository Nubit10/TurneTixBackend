/**
 * El audio del llamado, generado en el servidor con Piper (SPEC-23; monolito
 * `lib/voz/piper.ts`). Una sola voz para todas las salas, sin internet.
 *
 * Cuida el servidor, que es uno solo (D2: un Piper por audio, sin "Piper
 * vivo"):
 *   - como mucho `maxProcesses` Piper a la vez; los llamados antes que lo
 *     precalentado (`VoiceQueue`);
 *   - veinte televisores pidiendo el mismo audio lo generan UNA vez;
 *   - caché en memoria con tope de bytes y vencimiento;
 *   - un Piper que pasa de 10 s se mata.
 *
 * LA CLAVE DEL AUDIO ES EL TEXTO (con el modelo, la velocidad y el negocio),
 * no el turno: el audio precalentado al llegar el paciente sirve al llamarlo,
 * y si entre tanto cambió el consultorio el texto cambia y no se aprovecha:
 * nunca suena un consultorio viejo.
 */
import { createHash } from 'node:crypto';
import { AudioCache } from './audio-cache';
import { type Encoder, type VoiceAudio, wavEncoder } from './encoder';
import { type Launcher, runProcess, VoiceUnavailable } from './process';
import { DiscardedJob, type Ticket, VoiceQueue } from './voice-queue';

export type Gender = 'female' | 'male';

export interface SpeechSettings {
  /** 1 = normal. Piper la recibe invertida como `--length_scale`. */
  speed: number;
  gender: Gender;
}

/** Un modelo de Piper y sus muestras por segundo (`audio.sample_rate` de su `.onnx.json`). */
export interface VoiceModel {
  path: string;
  sampleRate: number;
}

export interface EngineOptions {
  bin?: string;
  /** El modelo común: el de cualquier género que no tenga el suyo. */
  common?: VoiceModel;
  byGender?: Partial<Record<Gender, VoiceModel>>;
  launch: Launcher;
  /** WAV si falta; el servicio pone ffmpeg cuando lo detecta. */
  encoder?: () => Encoder;
  timeoutMs?: number;
  maxProcesses?: number;
  maxCacheBytes?: number;
  callTtlMs?: number;
  now?: () => number;
}

export interface VoiceEngine {
  available: () => boolean;
  /** Los géneros con modelo (propio o el común). */
  genders: () => Gender[];
  /** Un televisor espera este audio: prioridad de llamado. */
  generate: (
    text: string,
    settings: SpeechSettings,
    tag: string,
  ) => Promise<VoiceAudio>;
  /** "Escuchar" en Ajustes: no adelanta a ningún llamado. */
  probe: (text: string, settings: SpeechSettings) => Promise<VoiceAudio>;
  /** Baja prioridad y sin respuesta: si no cabe o falla, se generará al llamar. */
  warm: (text: string, settings: SpeechSettings, tag: string) => void;
  /** Cambio de día de ese negocio. */
  clear: (tag: string) => void;
  cacheBytes: () => number;
}

/** Era 3 s en el monolito: con frases largas mataba procesos sanos. */
const TIMEOUT_MS = 10_000;
const MAX_PROCESSES = 2;
/** Sin ffmpeg cada audio es un WAV de 130–180 KB: cabe la sala de hoy. */
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const CALL_TTL_MS = 15 * 60_000;
/** Lo precalentado no llena la caché: deja el 10 % para los llamados. */
const WARM_ROOM = 0.9;
/** "Escuchar" no tiene negocio en la clave: no se guarda en la caché de nadie. */
const PROBE_TAG = '';

const scaleOf = (speed: number) => (1 / speed).toFixed(2);

function keyOf(text: string, s: SpeechSettings, model: string, tag: string) {
  return createHash('sha256')
    .update(`${tag}\n${model}\n${s.speed}\n${text}`)
    .digest('hex');
}

interface Route extends VoiceModel {
  bin: string;
}

interface Job {
  key: string;
  text: string;
  settings: SpeechSettings;
  ticket: Ticket;
  /** "Escuchar": no se guarda. */
  keep: boolean;
}

interface Running {
  promise: Promise<VoiceAudio>;
  ticket: Ticket;
}

const notInstalled = () =>
  Promise.reject(
    new VoiceUnavailable('La voz del servidor no está instalada.'),
  );

export function createPiperEngine(options: EngineOptions): VoiceEngine {
  const { bin } = options;
  const now = options.now ?? Date.now;
  const cache = new AudioCache(options.maxCacheBytes ?? MAX_CACHE_BYTES, now);
  const queue = new VoiceQueue(options.maxProcesses ?? MAX_PROCESSES);
  const running = new Map<string, Running>();
  const encoder = options.encoder ?? (() => wavEncoder);
  const callTtl = options.callTtlMs ?? CALL_TTL_MS;
  /** Por negocio: lo que termina tras su cambio de día no se guarda. */
  const days = new Map<string, number>();

  function routeFor(s: SpeechSettings): Route | null {
    const model = options.byGender?.[s.gender] ?? options.common;
    return bin && model ? { bin, ...model } : null;
  }

  async function synthesize(job: Job, route: Route): Promise<VoiceAudio> {
    const pcm = await runProcess({
      bin: route.bin,
      args: [
        '--model',
        route.path,
        '--output_raw',
        '--length_scale',
        scaleOf(job.settings.speed),
      ],
      input: job.text,
      launch: options.launch,
      timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    });
    return encoder().encode(pcm, route.sampleRate);
  }

  async function produce(job: Job, route: Route): Promise<VoiceAudio> {
    const day = days.get(job.ticket.tag) ?? 0;
    const audio = await queue.withTurn(job.ticket, () =>
      synthesize(job, route),
    );
    if (job.keep && day === (days.get(job.ticket.tag) ?? 0))
      cache.save(
        job.key,
        job.ticket.tag,
        audio,
        job.ticket.priority === 'warm' ? Infinity : callTtl,
      );
    return audio;
  }

  function start(job: Job, route: Route): Promise<VoiceAudio> {
    const promise = produce(job, route).finally(() => running.delete(job.key));
    running.set(job.key, { promise, ticket: job.ticket });
    return promise;
  }

  /** Solo se reintenta lo que nunca corrió (cambio de día); un Piper que falló no. */
  const retryIfDiscarded = (
    error: unknown,
    again: () => Promise<VoiceAudio>,
  ) => {
    if (error instanceof DiscardedJob) return again();
    throw error;
  };

  function generate(
    text: string,
    settings: SpeechSettings,
    tag: string,
  ): Promise<VoiceAudio> {
    const route = routeFor(settings);
    if (!route) return notInstalled();
    const key = keyOf(text, settings, route.path, tag);
    const saved = cache.read(key);
    if (saved) {
      cache.renew(key, callTtl);
      return Promise.resolve(saved);
    }
    const inFlight = running.get(key);
    if (inFlight) {
      // Un llamado que encuentra su audio precalentándose lo sube de prioridad.
      if (inFlight.ticket.priority === 'warm') {
        inFlight.ticket.priority = 'call';
        queue.dispatch();
      }
      return inFlight.promise.catch((error: unknown) =>
        retryIfDiscarded(error, () => generate(text, settings, tag)),
      );
    }
    return start(
      { key, text, settings, ticket: { priority: 'call', tag }, keep: true },
      route,
    );
  }

  function probe(text: string, settings: SpeechSettings): Promise<VoiceAudio> {
    const route = routeFor(settings);
    if (!route) return notInstalled();
    const key = keyOf(text, settings, route.path, PROBE_TAG);
    const inFlight = running.get(key);
    if (inFlight) return inFlight.promise;
    return start(
      {
        key,
        text,
        settings,
        ticket: { priority: 'warm', tag: PROBE_TAG },
        keep: false,
      },
      route,
    );
  }

  function warm(text: string, settings: SpeechSettings, tag: string) {
    const route = routeFor(settings);
    if (!route) return;
    const key = keyOf(text, settings, route.path, tag);
    if (running.has(key)) return;
    if (cache.read(key)) return cache.renew(key, Infinity);
    if (!cache.hasRoom(WARM_ROOM)) return;
    void start(
      { key, text, settings, ticket: { priority: 'warm', tag }, keep: true },
      route,
    ).catch(() => {});
  }

  function clear(tag: string) {
    days.set(tag, (days.get(tag) ?? 0) + 1);
    queue.discardWarm(tag);
    cache.clear(tag);
  }

  const models = [options.common, ...Object.values(options.byGender ?? {})];
  const genders = (['female', 'male'] as const).filter((g) =>
    Boolean(bin && (options.byGender?.[g] ?? options.common)),
  );
  return {
    available: () => Boolean(bin && models.some(Boolean)),
    genders: () => [...genders],
    generate,
    probe,
    warm,
    clear,
    cacheBytes: () => cache.size,
  };
}
