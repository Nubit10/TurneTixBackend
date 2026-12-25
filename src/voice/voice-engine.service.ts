import { fork, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cpus, constants, setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  compressedFormat,
  type Encoder,
  ffmpegEncoder,
  hasFfmpeg,
  type VoiceFormat,
  wavEncoder,
} from './engine/encoder';
import {
  SPEAKERS,
  speakerFor,
  type Speaker,
} from '../settings/helpers/speakers';
import { piperSynthesizer, type VoiceModel } from './engine/piper-engine';
import type { Launcher, VoiceProcess } from './engine/process';
import {
  type MotorProcess,
  type SupertonicSynthesizer,
  supertonicSynthesizer,
} from './engine/supertonic-engine';
import {
  createVoiceEngine,
  type Gender,
  type VoiceEngine,
} from './engine/voice-engine';

/** `voz/` del repositorio: ahí deja el motor `npm run voz:instalar` si no se le dice otra. */
const VOICE_DIR = resolve(__dirname, '..', '..', 'voz');
const MOTOR = join(VOICE_DIR, 'motor.mjs');

/** Las voces "medium" de Piper son de 22050 Hz; manda el `.onnx.json` del modelo. */
const DEFAULT_SAMPLE_RATE = 22050;

function sampleRateOf(model: string): number {
  try {
    const json = JSON.parse(readFileSync(`${model}.json`, 'utf8')) as {
      audio?: { sample_rate?: unknown };
    };
    const rate = json.audio?.sample_rate;
    return Number.isInteger(rate) && (rate as number) > 0
      ? (rate as number)
      : DEFAULT_SAMPLE_RATE;
  } catch {
    return DEFAULT_SAMPLE_RATE;
  }
}

/** 503: sin motor de voz, o falló; el televisor (o el navegador) usa su voz. */
export const NO_SERVER_VOICE = 'La voz del servidor no está disponible.';

/** Lo que `GET /settings/voice` cuenta de la voz del servidor (SPEC-23). */
export interface ServerVoice {
  available: boolean;
  format: VoiceFormat;
  genders: Gender[];
  /** SPEC-53: las voces para elegir; vacía si el motor tiene una sola. */
  speakers: Array<Omit<Speaker, 'style'>>;
}

/**
 * El motor de voz del proceso (SPEC-23 y SPEC-53): uno para todos los negocios.
 * Si está instalado Supertonic (`npm run voz:instalar`), ese, con sus voces; si
 * no, Piper (`PIPER_*`); sin ninguno, las rutas contestan 503 y cada televisor
 * usa su voz.
 */
@Injectable()
export class VoiceEngineService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(VoiceEngineService.name);
  private readonly children = new Set<VoiceProcess>();
  private encoder: Encoder = wavEncoder;
  private readonly supertonic: SupertonicSynthesizer | null;
  readonly engine: VoiceEngine;

  constructor(private readonly config: ConfigService) {
    this.supertonic = this.installedSupertonic();
    this.engine = createVoiceEngine(this.supertonic ?? this.piper(), {
      encoder: () => this.encoder,
    });
  }

  private piper() {
    const model = (name: string): VoiceModel | undefined => {
      const path = this.config.get<string>(name)?.trim();
      return path ? { path, sampleRate: sampleRateOf(path) } : undefined;
    };
    return piperSynthesizer({
      bin: this.config.get<string>('PIPER_BIN')?.trim() || undefined,
      common: model('PIPER_MODEL'),
      byGender: {
        female: model('PIPER_MODEL_FEMALE'),
        male: model('PIPER_MODEL_MALE'),
      },
      launch: this.launch,
    });
  }

  private installedSupertonic(): SupertonicSynthesizer | null {
    const dir = resolve(
      this.config.get<string>('VOICE_ENGINE_DIR')?.trim() || VOICE_DIR,
    );
    const pieces = [
      join(dir, 'node_modules', 'onnxruntime-node'),
      // El instalador lo escribe al final, con todo descargado y comprobado.
      join(dir, 'modelo', 'instalado.json'),
      MOTOR,
    ];
    if (!SPEAKERS.length || !pieces.every((path) => existsSync(path)))
      return null;
    return supertonicSynthesizer({
      launch: () => this.launchMotor(dir),
      styleOf: (settings) => speakerFor(settings).style,
      genders: ['female', 'male'],
      onTrouble: (message) => this.logger.warn(message),
    });
  }

  /** ffmpeg se detecta una vez al arrancar; mientras tanto, WAV. */
  async onModuleInit() {
    if (!this.engine.available()) {
      this.logger.log(
        'Voz del servidor apagada (falta `npm run voz:instalar`): cada televisor usa su voz.',
      );
      return;
    }
    // Encendido desde ya: el primer llamado no espera a que cargue el modelo.
    this.supertonic?.start();
    const bin = this.config.get<string>('FFMPEG_BIN')?.trim() || 'ffmpeg';
    if (await hasFfmpeg(bin, this.launch))
      this.encoder = ffmpegEncoder({
        bin,
        format: compressedFormat(this.config.get<string>('VOICE_FORMAT')),
        launch: this.launch,
      });
    this.logger.log(
      `Voz del servidor lista (${this.supertonic ? `Supertonic, ${SPEAKERS.length} voces` : 'Piper'}, audio ${this.encoder.format}).`,
    );
  }

  /** Al apagar no queda ningún proceso de voz vivo (regla 13). */
  onApplicationShutdown() {
    this.supertonic?.stop();
    for (const child of this.children) child.kill('SIGKILL');
    this.children.clear();
  }

  status(): ServerVoice {
    const available = this.engine.available();
    return {
      available,
      format: available ? this.encoder.format : 'wav',
      genders: this.engine.genders(),
      speakers: this.supertonic
        ? SPEAKERS.map(({ id, name, gender, description }) => ({
            id,
            name,
            gender,
            description,
          }))
        : [],
    };
  }

  private launchMotor(dir: string): MotorProcess {
    const child = fork(MOTOR, [dir], {
      serialization: 'advanced',
      // Solo lo suyo: el motor no necesita las claves de la API.
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        VOICE_THREADS: String(this.threads()),
      },
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    try {
      // Atender a la gente va antes que preparar un audio.
      if (child.pid)
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Sin permiso para cambiarla: sigue con la normal.
    }
    return child;
  }

  /** Con 2 núcleos un audio sale en cerca de 1 s; más no lo mejora. */
  private threads(): number {
    const wanted = Number(this.config.get<string>('VOICE_THREADS'));
    if (Number.isInteger(wanted) && wanted > 0) return wanted;
    return cpus().length > 2 ? 2 : 1;
  }

  private readonly launch: Launcher = (bin, args) => {
    const child = spawn(bin, args, {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const tracked = child as unknown as VoiceProcess;
    this.children.add(tracked);
    child.once('close', () => this.children.delete(tracked));
    child.once('error', () => this.children.delete(tracked));
    return tracked;
  };
}
