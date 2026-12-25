/**
 * Piper (SPEC-23; monolito `lib/voz/piper.ts`): un proceso por audio, con una
 * sola voz. Desde SPEC-53 es el respaldo: se usa si el motor de varias voces
 * (`supertonic-engine.ts`) no está instalado. Un Piper que pasa de 10 s se mata.
 */
import { type Launcher, runProcess } from './process';
import {
  createVoiceEngine,
  type EngineLimits,
  type Gender,
  type SpeechSettings,
  type Synthesizer,
  type VoiceEngine,
} from './voice-engine';

/** Un modelo de Piper y sus muestras por segundo (`audio.sample_rate` de su `.onnx.json`). */
export interface VoiceModel {
  path: string;
  sampleRate: number;
}

export interface PiperOptions {
  bin?: string;
  /** El modelo común: el de cualquier género que no tenga el suyo. */
  common?: VoiceModel;
  byGender?: Partial<Record<Gender, VoiceModel>>;
  launch: Launcher;
  timeoutMs?: number;
}

/** Era 3 s en el monolito: con frases largas mataba procesos sanos. */
const TIMEOUT_MS = 10_000;

/** Piper recibe la velocidad invertida, como `--length_scale`. */
const scaleOf = (speed: number) => (1 / speed).toFixed(2);

export function piperSynthesizer(options: PiperOptions): Synthesizer {
  const { bin } = options;
  const modelFor = ({ gender }: Pick<SpeechSettings, 'gender'>) =>
    bin ? (options.byGender?.[gender] ?? options.common ?? null) : null;
  const genders = (['female', 'male'] as const).filter((gender) =>
    modelFor({ gender }),
  );
  return {
    available: () => genders.length > 0,
    genders: () => [...genders],
    voiceOf: (settings) => modelFor(settings)?.path ?? null,
    synthesize: async (text, settings) => {
      const model = modelFor(settings)!;
      const pcm = await runProcess({
        bin: bin!,
        args: [
          '--model',
          model.path,
          '--output_raw',
          '--length_scale',
          scaleOf(settings.speed),
        ],
        input: text,
        launch: options.launch,
        timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
      });
      return { pcm, sampleRate: model.sampleRate };
    },
  };
}

export const createPiperEngine = (
  options: PiperOptions & EngineLimits,
): VoiceEngine => createVoiceEngine(piperSynthesizer(options), options);
