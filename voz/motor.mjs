/**
 * EL MOTOR DE VOZ (SPEC-53): un proceso aparte que carga Supertonic 3 una sola
 * vez y convierte textos en audio, sin internet y sin tarjeta gráfica.
 *
 * Lo arranca la API (`src/voice/engine/supertonic-engine.ts`) con `fork`:
 *
 *   node motor.mjs <carpeta con node_modules y modelo>   VOICE_THREADS=N
 *
 *   recibe  { id, text, voice: 'F3', speed: 1 }     o una mezcla: 'F1*0.5+F2*0.5'
 *   manda   { ready: true, sampleRate }        el modelo quedó cargado
 *           { id, pcm }                        16 bits, mono
 *           { id, error: true }                ese audio no salió
 *
 * El texto lleva el nombre del paciente: entra por el canal del proceso, nunca
 * por los argumentos, y no se escribe en ningún registro.
 *
 * Los pasos del modelo siguen el ejemplo oficial para Node de Supertone
 * (https://github.com/supertone-inc/supertonic, MIT); ver `LICENCIAS.md`.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { clean } from './limpieza.mjs';

const DIR = process.argv[2];
const ort = createRequire(join(DIR, 'package.json'))('onnxruntime-node');
const MODEL = join(DIR, 'modelo');
const json = (path) => JSON.parse(readFileSync(join(MODEL, path), 'utf8'));

/** Más pasos, más detalle y más demora. 8 es lo que recomienda el fabricante. */
const STEPS = 8;
/** Más lento, el modelo repite palabras; más rápido, se come el final. */
const MIN_SPEED = 0.7;
const MAX_SPEED = 1.5;
/** Las cuatro voces al mismo volumen, sin que un pico sature el televisor. */
const LOUDNESS = 0.11;
const PEAK = 0.95;
/** Lo que se deja de silencio al empezar y al terminar. */
const EDGE_SECONDS = 0.08;
const SILENCE = 0.006;

const config = json('onnx/tts.json');
const letters = json('onnx/unicode_indexer.json');
const SAMPLE_RATE = config.ae.sample_rate;
const CHUNK = config.ae.base_chunk_size * config.ttl.chunk_compress_factor;
const CHANNELS = config.ttl.latent_dim * config.ttl.chunk_compress_factor;

const floats = (data, dims) =>
  new ort.Tensor('float32', data instanceof Float32Array ? data : Float32Array.from(data), dims);

async function load() {
  const options = {
    intraOpNumThreads: Math.max(1, Number(process.env.VOICE_THREADS) || 2),
    interOpNumThreads: 1,
  };
  const open = (name) => ort.InferenceSession.create(join(MODEL, 'onnx', `${name}.onnx`), options);
  const [duration, text, latent, vocoder] = await Promise.all(
    ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder'].map(open),
  );
  return { duration, text, latent, vocoder };
}

const styles = new Map();
/** «F1*0.5+F2*0.5» → las voces y su parte, que siempre suma 1. */
function recipeOf(voice) {
  const parts = voice.split('+').map((part) => {
    const [, name, share = '1'] = /^([FM][1-5])(?:\*(\d*\.?\d+))?$/.exec(part.trim()) ?? [];
    if (!name) throw new Error('Voz desconocida.');
    return { raw: json(`voice_styles/${name}.json`), share: Number(share) };
  });
  const total = parts.reduce((sum, p) => sum + p.share, 0);
  if (!(total > 0)) throw new Error('Voz desconocida.');
  return parts.map((p) => ({ ...p, share: p.share / total }));
}

function styleOf(voice) {
  let style = styles.get(voice);
  if (!style) {
    const parts = recipeOf(voice);
    const blend = (key) => {
      const { dims } = parts[0].raw[key];
      const out = new Float32Array(dims.reduce((a, b) => a * b, 1));
      for (const { raw, share } of parts)
        raw[key].data.flat(Infinity).forEach((v, i) => (out[i] += v * share));
      return floats(out, dims);
    };
    style = { ttl: blend('style_ttl'), dp: blend('style_dp') };
    styles.set(voice, style);
  }
  return style;
}

/** Las letras como números, marcadas como español. Lo que el modelo no conoce se quita. */
function idsOf(text) {
  const clean = text
    .normalize('NFKD')
    .replace(/[–—‑]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’´`]/g, "'")
    .replace(/[_[\]|/#<>\\]/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const ended = /[.!?;:]$/.test(clean) ? clean : `${clean}.`;
  const ids = [];
  for (const letter of `<es>${ended}</es>`) {
    const id = letters[letter.codePointAt(0)];
    if (Number.isInteger(id) && id >= 0) ids.push(BigInt(id));
  }
  return BigInt64Array.from(ids);
}

function noise(size) {
  const out = new Float32Array(size);
  for (let i = 0; i < size; i++)
    out[i] =
      Math.sqrt(-2 * Math.log(Math.max(1e-10, Math.random()))) *
      Math.cos(2 * Math.PI * Math.random());
  return out;
}

async function speak(model, { text, voice, speed }) {
  const style = styleOf(voice);
  const ids = idsOf(text);
  const textIds = new ort.Tensor('int64', ids, [1, ids.length]);
  const textMask = floats(new Float32Array(ids.length).fill(1), [1, 1, ids.length]);

  const { duration } = await model.duration.run({
    text_ids: textIds,
    style_dp: style.dp,
    text_mask: textMask,
  });
  const seconds = duration.data[0] / Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
  const { text_emb } = await model.text.run({
    text_ids: textIds,
    style_ttl: style.ttl,
    text_mask: textMask,
  });

  // Parte de ruido y lo afina en `STEPS` pasos hasta que es la voz.
  const length = Math.ceil((seconds * SAMPLE_RATE) / CHUNK);
  const latentMask = floats(new Float32Array(length).fill(1), [1, 1, length]);
  let latent = floats(noise(CHANNELS * length), [1, CHANNELS, length]);
  for (let step = 0; step < STEPS; step++) {
    const { denoised_latent } = await model.latent.run({
      noisy_latent: latent,
      text_emb,
      style_ttl: style.ttl,
      text_mask: textMask,
      latent_mask: latentMask,
      total_step: floats([STEPS], [1]),
      current_step: floats([step], [1]),
    });
    latent = floats(denoised_latent.data, [1, CHANNELS, length]);
  }
  const { wav_tts } = await model.vocoder.run({ latent });
  const wave = wav_tts.data.subarray(0, Math.floor(seconds * SAMPLE_RATE));
  return pcmOf(clean(wave, SAMPLE_RATE));
}

/** Sin silencios de sobra, al mismo volumen que las demás voces y en 16 bits. */
function pcmOf(wave) {
  let start = wave.findIndex((v) => Math.abs(v) > SILENCE);
  let end = wave.findLastIndex((v) => Math.abs(v) > SILENCE);
  if (start < 0) throw new Error('Audio vacío.');
  const edge = Math.floor(EDGE_SECONDS * SAMPLE_RATE);
  start = Math.max(0, start - edge);
  end = Math.min(wave.length, end + edge);
  const heard = wave.subarray(start, end);

  let peak = 0;
  let energy = 0;
  for (const v of heard) {
    peak = Math.max(peak, Math.abs(v));
    energy += v * v;
  }
  const gain = Math.min(LOUDNESS / Math.sqrt(energy / heard.length), PEAK / peak);
  const pcm = Buffer.allocUnsafe(heard.length * 2);
  for (let i = 0; i < heard.length; i++)
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, heard[i] * gain)) * 32767), i * 2);
  return pcm;
}

// Si la API se cae, el motor no se queda solo.
process.on('disconnect', () => process.exit(0));

const model = await load();
process.on('message', (job) => {
  speak(model, job).then(
    (pcm) => process.send({ id: job.id, pcm }),
    () => process.send({ id: job.id, error: true }),
  );
});
process.send({ ready: true, sampleRate: SAMPLE_RATE });
