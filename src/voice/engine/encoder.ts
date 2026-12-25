/**
 * El PCM del motor a un audio que el televisor reproduce (SPEC-23, regla 7;
 * monolito `lib/voz/{wav,codificador}.ts`).
 *
 * Con ffmpeg: MP3 de 96 kbps (≈35 KB por llamado) u Opus de 48 kbps. Sin
 * ffmpeg, o si una conversión falla, WAV (≈400 KB): la voz nunca depende de
 * ffmpeg.
 */
import { type Launcher, runProcess } from './process';

export type AudioType = 'audio/wav' | 'audio/mpeg' | 'audio/ogg';

export interface VoiceAudio {
  bytes: Uint8Array;
  type: AudioType;
}

export interface Encoder {
  /** 'mp3' | 'opus' | 'wav': lo que de verdad sale (sin fallos). */
  readonly format: VoiceFormat;
  encode: (pcm: Uint8Array, sampleRate: number) => Promise<VoiceAudio>;
}

export const COMPRESSED_FORMATS = ['mp3', 'opus'] as const;
export type CompressedFormat = (typeof COMPRESSED_FORMATS)[number];
export type VoiceFormat = CompressedFormat | 'wav';

const FORMATS: Record<CompressedFormat, { type: AudioType; args: string[] }> = {
  mp3: {
    type: 'audio/mpeg',
    args: ['-c:a', 'libmp3lame', '-b:a', '96k', '-f', 'mp3'],
  },
  opus: {
    type: 'audio/ogg',
    args: ['-c:a', 'libopus', '-b:a', '48k', '-f', 'ogg'],
  },
};

const CONVERSION_TIMEOUT_MS = 2000;
const DETECTION_TIMEOUT_MS = 3000;
const WAV_HEADER_BYTES = 44;

export function compressedFormat(value: string | undefined): CompressedFormat {
  return value?.trim().toLowerCase() === 'opus' ? 'opus' : 'mp3';
}

/** PCM de 16 bits mono dentro de un WAV. */
export function wavFromPcm(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const wav = new Uint8Array(WAV_HEADER_BYTES + pcm.byteLength);
  const view = new DataView(wav.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++)
      view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  wav.set(pcm, WAV_HEADER_BYTES);
  return wav;
}

export const wavEncoder: Encoder = {
  format: 'wav',
  encode: (pcm, sampleRate) =>
    Promise.resolve({ bytes: wavFromPcm(pcm, sampleRate), type: 'audio/wav' }),
};

export function ffmpegEncoder(options: {
  bin: string;
  format: CompressedFormat;
  launch: Launcher;
}): Encoder {
  const { type, args } = FORMATS[options.format];
  return {
    format: options.format,
    encode: async (pcm, sampleRate) => {
      try {
        const bytes = await runProcess({
          bin: options.bin,
          args: [
            '-hide_banner',
            '-loglevel',
            'error',
            '-f',
            's16le',
            '-ar',
            String(sampleRate),
            '-ac',
            '1',
            '-i',
            'pipe:0',
            ...args,
            'pipe:1',
          ],
          input: pcm,
          launch: options.launch,
          timeoutMs: CONVERSION_TIMEOUT_MS,
        });
        return { bytes, type };
      } catch {
        return wavEncoder.encode(pcm, sampleRate);
      }
    },
  };
}

/** `ffmpeg -version` responde: está instalado. */
export async function hasFfmpeg(
  bin: string,
  launch: Launcher,
): Promise<boolean> {
  try {
    await runProcess({
      bin,
      args: ['-version'],
      input: '',
      launch,
      timeoutMs: DETECTION_TIMEOUT_MS,
    });
    return true;
  } catch {
    return false;
  }
}
