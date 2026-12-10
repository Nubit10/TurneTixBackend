import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
  createPiperEngine,
  type Gender,
  type VoiceEngine,
  type VoiceModel,
} from './engine/piper-engine';
import type { Launcher, VoiceProcess } from './engine/process';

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

/** 503: sin Piper, o falló; el televisor (o el navegador) usa su voz. */
export const NO_SERVER_VOICE = 'La voz del servidor no está disponible.';

/** Lo que `GET /settings/voice` cuenta de la voz del servidor (SPEC-23). */
export interface ServerVoice {
  available: boolean;
  format: VoiceFormat;
  genders: Gender[];
}

/**
 * El motor de voz del proceso (SPEC-23): uno para todos los negocios, armado
 * con las variables `PIPER_*`, `VOICE_FORMAT` y `FFMPEG_BIN`. Sin
 * `PIPER_BIN`, no hay voz del servidor y las rutas contestan 503.
 */
@Injectable()
export class VoiceEngineService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(VoiceEngineService.name);
  private readonly children = new Set<VoiceProcess>();
  private encoder: Encoder = wavEncoder;
  readonly engine: VoiceEngine;

  constructor(private readonly config: ConfigService) {
    const model = (name: string): VoiceModel | undefined => {
      const path = this.config.get<string>(name)?.trim();
      return path ? { path, sampleRate: sampleRateOf(path) } : undefined;
    };
    this.engine = createPiperEngine({
      bin: this.config.get<string>('PIPER_BIN')?.trim() || undefined,
      common: model('PIPER_MODEL'),
      byGender: {
        female: model('PIPER_MODEL_FEMALE'),
        male: model('PIPER_MODEL_MALE'),
      },
      launch: this.launch,
      encoder: () => this.encoder,
    });
  }

  /** ffmpeg se detecta una vez al arrancar; mientras tanto, WAV. */
  async onModuleInit() {
    if (!this.engine.available()) {
      this.logger.log(
        'Voz del servidor apagada (sin PIPER_BIN o PIPER_MODEL): cada televisor usa su voz.',
      );
      return;
    }
    const bin = this.config.get<string>('FFMPEG_BIN')?.trim() || 'ffmpeg';
    if (await hasFfmpeg(bin, this.launch))
      this.encoder = ffmpegEncoder({
        bin,
        format: compressedFormat(this.config.get<string>('VOICE_FORMAT')),
        launch: this.launch,
      });
    this.logger.log(
      `Voz del servidor lista (Piper, audio ${this.encoder.format}).`,
    );
  }

  /** Al apagar no queda ningún Piper vivo (regla 13). */
  onApplicationShutdown() {
    for (const child of this.children) child.kill('SIGKILL');
    this.children.clear();
  }

  status(): ServerVoice {
    const available = this.engine.available();
    return {
      available,
      format: available ? this.encoder.format : 'wav',
      genders: this.engine.genders(),
    };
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
