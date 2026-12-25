/**
 * Deja limpia la voz que sale del modelo (SPEC-53): sin retumbe, sin soplido y
 * con las «s» en su sitio. Todo es sobre el audio ya completo, así que los
 * filtros van de ida y vuelta: no corren ni deforman la voz.
 */

/** Lo que la voz no usa: por debajo retumba, por encima solo hay soplido. */
const LOWEST = 70;
const HIGHEST = 14_500;
/** Desde aquí están las «s», la «ch» y la «f». */
const SIBILANCE_FROM = 4_800;
/** Cuánto pueden sonar esas letras frente al resto de la voz (-20 dB). */
const SIBILANCE_CAP = 0.1;
/** Entre palabras, lo que quede por debajo de esto (-38 dB) se baja más. */
const FLOOR = 0.0126;
const BLOCK_SECONDS = 0.004;

/** Filtro de segundo orden (fórmulas de Robert Bristow-Johnson). */
function biquad(type, frequency, sampleRate) {
  const w = (2 * Math.PI * frequency) / sampleRate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const side = (type === 'low' ? 1 - cos : 1 + cos) / 2 / a0;
  const middle = type === 'low' ? 2 * side : -2 * side;
  return [side, middle, side, (-2 * cos) / a0, (1 - alpha) / a0];
}

function pass(wave, [b0, b1, b2, a1, a2], backwards) {
  const out = new Float32Array(wave.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let n = 0; n < wave.length; n++) {
    const i = backwards ? wave.length - 1 - n : n;
    const x = wave[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

const filter = (wave, type, frequency, sampleRate) => {
  const shape = biquad(type, frequency, sampleRate);
  return pass(pass(wave, shape, false), shape, true);
};

const rms = (wave, from = 0, to = wave.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += wave[i] * wave[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};

/** El volumen de la voz sin contar los silencios. */
function speechLevel(wave, block) {
  const levels = [];
  for (let i = 0; i + block <= wave.length; i += block)
    levels.push(rms(wave, i, i + block));
  const loud = Math.max(...levels) / 10;
  const active = levels.filter((l) => l > loud);
  return Math.sqrt(active.reduce((sum, l) => sum + l * l, 0) / active.length);
}

/** Aplica a cada trozo la ganancia que diga `gainOf`, sin saltos entre trozos. */
function ride(wave, block, spread, gainOf) {
  const count = Math.ceil(wave.length / block);
  const gains = Array.from({ length: count }, (_, i) =>
    gainOf(rms(wave, i * block, Math.min(wave.length, (i + 1) * block))),
  );
  const smooth = gains.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - spread); k <= Math.min(count - 1, i + spread); k++, n++)
      sum += gains[k];
    return sum / n;
  });
  return wave.map((v, i) => {
    const at = i / block - 0.5;
    const left = Math.max(0, Math.floor(at));
    const right = Math.min(count - 1, left + 1);
    const part = Math.min(1, Math.max(0, at - left));
    return v * (smooth[left] * (1 - part) + smooth[right] * part);
  });
}

export function clean(raw, sampleRate) {
  const block = Math.round(BLOCK_SECONDS * sampleRate);
  const voice = filter(filter(raw, 'high', LOWEST, sampleRate), 'low', HIGHEST, sampleRate);
  const level = speechLevel(voice, block);

  // Las letras que silban van por aparte: se bajan solo cuando se pasan.
  const body = filter(voice, 'low', SIBILANCE_FROM, sampleRate);
  const hiss = voice.map((v, i) => v - body[i]);
  const cap = level * SIBILANCE_CAP;
  const soft = ride(hiss, block, 1, (l) => (l > cap ? cap / l : 1));
  const joined = body.map((v, i) => v + soft[i]);

  // Entre palabras no queda soplido.
  const floor = level * FLOOR;
  return ride(joined, block, 5, (l) => (l < floor ? Math.max(0.1, l / floor) : 1));
}
