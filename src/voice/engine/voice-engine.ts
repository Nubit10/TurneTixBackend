/**
 * El audio de los llamados: la cola, la caché y quién lo genera (SPEC-23 y
 * SPEC-53). No sabe de Piper ni de Supertonic: eso es el `Synthesizer`.
 *
 * Cuida el servidor, que es uno solo:
 *   - como mucho `maxProcesses` audios a la vez; los llamados antes que lo
 *     precalentado (`VoiceQueue`);
 *   - veinte televisores pidiendo el mismo audio lo generan UNA vez;
 *   - caché en memoria con tope de bytes y vencimiento.
 *
 * LA CLAVE DEL AUDIO ES EL TEXTO (con la voz, la velocidad y el negocio),
 * no el turno: el audio precalentado al llegar el paciente sirve al llamarlo,
 * y si entre tanto cambió el consultorio el texto cambia y no se aprovecha:
 * nunca suena un consultorio viejo.
 */
import { createHash } from 'node:crypto';
import { AudioCache } from './audio-cache';
import { type Encoder, type VoiceAudio, wavEncoder } from './encoder';
import { VoiceUnavailable } from './process';
import { DiscardedJob, type Ticket, VoiceQueue } from './voice-queue';

export type Gender = 'female' | 'male';

export interface SpeechSettings {
  /** 1 = normal. */
  speed: number;
  gender: Gender;
  /** SPEC-53: la voz elegida, si el motor tiene varias; sin ella, la de su género. */
  speaker?: string | null;
}

/** El audio crudo: 16 bits, mono. */
export interface Speech {
  pcm: Uint8Array;
  sampleRate: number;
}

/** Quien convierte el texto en audio. */
export interface Synthesizer {
  available: () => boolean;
  genders: () => Gender[];
  /** La voz con que se diría (parte de la clave del audio); `null` = ninguna. */
  voiceOf: (settings: SpeechSettings) => string | null;
  synthesize: (text: string, settings: SpeechSettings) => Promise<Speech>;
}

export interface EngineLimits {
  /** WAV si falta; el servicio pone ffmpeg cuando lo detecta. */
  encoder?: () => Encoder;
  maxProcesses?: number;
  maxCacheBytes?: number;
  callTtlMs?: number;
  now?: () => number;
}

export interface VoiceEngine {
  available: () => boolean;
  /** Los géneros que puede decir. */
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
  /** Lo que ese negocio tenía por preparar y no empezó: cambió la voz o el texto. */
  discardWarm: (tag: string) => void;
  /** Cambio de día de ese negocio. */
  clear: (tag: string) => void;
  cacheBytes: () => number;
}

const MAX_PROCESSES = 2;
/** Un llamado en MP3 ocupa unos 40 KB: caben todos los que esperan hoy. */
const MAX_CACHE_BYTES = 64 * 1024 * 1024;
const CALL_TTL_MS = 15 * 60_000;
/** Lo precalentado no llena la caché: deja el 10 % para los llamados. */
const WARM_ROOM = 0.9;
/** "Escuchar" no tiene negocio en la clave: no se guarda en la caché de nadie. */
const PROBE_TAG = '';

function keyOf(text: string, s: SpeechSettings, voice: string, tag: string) {
  return createHash('sha256')
    .update(`${tag}\n${voice}\n${s.speed}\n${text}`)
    .digest('hex');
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

export function createVoiceEngine(
  synthesizer: Synthesizer,
  options: EngineLimits = {},
): VoiceEngine {
  const now = options.now ?? Date.now;
  const cache = new AudioCache(options.maxCacheBytes ?? MAX_CACHE_BYTES, now);
  const queue = new VoiceQueue(options.maxProcesses ?? MAX_PROCESSES);
  const running = new Map<string, Running>();
  const encoder = options.encoder ?? (() => wavEncoder);
  const callTtl = options.callTtlMs ?? CALL_TTL_MS;
  /** Por negocio: lo que termina tras su cambio de día no se guarda. */
  const days = new Map<string, number>();

  async function synthesize({ text, settings }: Job): Promise<VoiceAudio> {
    const { pcm, sampleRate } = await synthesizer.synthesize(text, settings);
    return encoder().encode(pcm, sampleRate);
  }

  async function produce(job: Job): Promise<VoiceAudio> {
    const day = days.get(job.ticket.tag) ?? 0;
    const audio = await queue.withTurn(job.ticket, () => synthesize(job));
    if (job.keep && day === (days.get(job.ticket.tag) ?? 0))
      cache.save(
        job.key,
        job.ticket.tag,
        audio,
        job.ticket.priority === 'warm' ? Infinity : callTtl,
      );
    return audio;
  }

  function start(job: Job): Promise<VoiceAudio> {
    const promise = produce(job).finally(() => running.delete(job.key));
    running.set(job.key, { promise, ticket: job.ticket });
    return promise;
  }

  /** Solo se reintenta lo que nunca corrió (cambio de día); uno que falló no. */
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
    const voice = synthesizer.voiceOf(settings);
    if (!voice) return notInstalled();
    const key = keyOf(text, settings, voice, tag);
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
    return start({
      key,
      text,
      settings,
      ticket: { priority: 'call', tag },
      keep: true,
    });
  }

  function probe(text: string, settings: SpeechSettings): Promise<VoiceAudio> {
    const voice = synthesizer.voiceOf(settings);
    if (!voice) return notInstalled();
    const key = keyOf(text, settings, voice, PROBE_TAG);
    const inFlight = running.get(key);
    if (inFlight) return inFlight.promise;
    return start({
      key,
      text,
      settings,
      ticket: { priority: 'listen', tag: PROBE_TAG },
      keep: false,
    });
  }

  function warm(text: string, settings: SpeechSettings, tag: string) {
    const voice = synthesizer.voiceOf(settings);
    if (!voice) return;
    const key = keyOf(text, settings, voice, tag);
    if (running.has(key)) return;
    if (cache.read(key)) return cache.renew(key, Infinity);
    if (!cache.hasRoom(WARM_ROOM)) return;
    void start({
      key,
      text,
      settings,
      ticket: { priority: 'warm', tag },
      keep: true,
    }).catch(() => {});
  }

  function clear(tag: string) {
    days.set(tag, (days.get(tag) ?? 0) + 1);
    queue.discardWarm(tag);
    cache.clear(tag);
  }

  return {
    available: synthesizer.available,
    genders: synthesizer.genders,
    generate,
    probe,
    warm,
    discardWarm: (tag) => queue.discardWarm(tag),
    clear,
    cacheBytes: () => cache.size,
  };
}
