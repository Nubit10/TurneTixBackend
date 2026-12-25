import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { BoardService } from '../board/board.service';
import type {
  CallVoice,
  RealtimeEvent,
} from '../realtime/interfaces/realtime-event';
import type { PublishListener } from '../realtime/realtime.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { EntityManager } from 'typeorm';
import { ffmpegEncoder } from './engine/encoder';
import type { Launcher } from './engine/process';
import type { VoiceEngine } from './engine/voice-engine';
import { VoiceAudioService } from './voice-audio.service';
import type { VoiceEngineService } from './voice-engine.service';

const VOICE: CallVoice = {
  id: 'labc',
  text: 'Ana Ruiz, consultorio número 3.',
  volume: 1,
  bell: false,
  gender: 'female',
  speed: 1,
};

function setup(available = true) {
  let listener: PublishListener = () => undefined;
  const realtime = {
    onPublish: (l: PublishListener) => {
      listener = l;
      return () => undefined;
    },
  } as unknown as RealtimeService;
  const engine = {
    available: () => available,
    generate: jest.fn(() =>
      Promise.resolve({ bytes: new Uint8Array([1]), type: 'audio/wav' }),
    ),
    warm: jest.fn(),
    discardWarm: jest.fn(),
    clear: jest.fn(),
  } as unknown as jest.Mocked<VoiceEngine>;
  const upcomingVoices = jest.fn(() =>
    Promise.resolve([
      { text: 'Luis, consultorio número 3.', speed: 1, gender: 'female' },
    ]),
  );
  const board = { upcomingVoices } as unknown as BoardService;
  const service = new VoiceAudioService(
    { engine } as unknown as VoiceEngineService,
    board,
    { findOne: () => Promise.resolve(null) } as unknown as EntityManager,
    realtime,
  );
  const publish = (businessId: string, ...events: RealtimeEvent[]) =>
    listener(businessId, events);
  return { service, engine, upcomingVoices, publish };
}

const called = (voice?: CallVoice): RealtimeEvent => ({
  type: 'ticket.called',
  repeated: false,
  voice,
  slot: {
    officeId: 'o',
    officeName: 'CONS 03',
    officeNumber: 3,
    seat: 'o:p',
    serviceId: 's',
    serviceName: 'Consulta',
    professionalId: 'p',
    professionalName: 'ANA',
    ticketId: 't1',
    patientName: 'ANA PEREZ',
    calledAt: new Date().toISOString(),
    timesCalled: 1,
  },
});

const tick = () => new Promise((r) => setImmediate(r));

describe('VoiceAudioService (SPEC-23)', () => {
  it('apunta el llamado al publicarse, empieza el audio y prepara a quienes esperan', async () => {
    const { service, engine, upcomingVoices, publish } = setup();
    publish('b1', called(VOICE));
    expect(engine.generate).toHaveBeenCalledWith(
      VOICE.text,
      expect.objectContaining({ speed: 1, gender: 'female' }),
      'b1',
    );
    await expect(service.audio('b1', 'labc')).resolves.toBeDefined();
    await tick();
    expect(upcomingVoices).toHaveBeenCalledWith('b1');
    expect(engine.warm).toHaveBeenCalledWith(
      'Luis, consultorio número 3.',
      expect.anything(),
      'b1',
    );
  });

  it('SPEC-53: al llegar alguien se prepara su audio, sin esperar el llamado', async () => {
    const { engine, upcomingVoices, publish } = setup();
    publish(
      'b1',
      { type: 'queue.changed', serviceId: 's', professionalId: 'p' },
      { type: 'admissions.changed', roomIds: ['r'] },
      { type: 'board.changed' },
    );
    await tick();
    await tick();
    // Tres avisos juntos: una consulta y otra por lo que cambió mientras tanto.
    expect(upcomingVoices).toHaveBeenCalledTimes(2);
    expect(engine.warm).toHaveBeenCalled();
    expect(engine.generate).not.toHaveBeenCalled();
  });

  it('SPEC-53: al cambiar los ajustes se descarta lo pendiente y se prepara de nuevo', async () => {
    const { engine, upcomingVoices, publish } = setup();
    publish('b1', { type: 'settings.changed' });
    await tick();
    expect(engine.discardWarm).toHaveBeenCalledWith('b1');
    expect(upcomingVoices).toHaveBeenCalledWith('b1');
  });

  it('SPEC-53: el audio sale con la voz elegida', async () => {
    const { service, engine, publish } = setup();
    publish('b1', called({ ...VOICE, speaker: 'mateo', gender: 'male' }));
    await service.audio('b1', 'labc');
    expect(engine.generate).toHaveBeenLastCalledWith(
      VOICE.text,
      expect.objectContaining({ speaker: 'mateo' }),
      'b1',
    );
  });

  it('el id de otro negocio no aparece; mal formado → 400', async () => {
    const { service, publish } = setup();
    publish('b1', called(VOICE));
    await expect(service.audio('b2', 'labc')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.audio('b1', 'no.vale')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('cambio de día: borra los llamados y la caché de ese negocio', async () => {
    const { service, engine, publish } = setup();
    publish('b1', called(VOICE));
    publish('b1', { type: 'day.changed' });
    expect(engine.clear).toHaveBeenCalledWith('b1');
    await expect(service.audio('b1', 'labc')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('sin Piper: no apunta nada (no guarda nombres) y responde 503', async () => {
    const { service, engine, publish } = setup(false);
    publish('b1', called(VOICE));
    expect(engine.generate).not.toHaveBeenCalled();
    await expect(service.audio('b1', 'labc')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('voice.test se apunta como un llamado', async () => {
    const { service, publish } = setup();
    publish('b1', { type: 'voice.test', voice: { ...VOICE, id: 'ltest' } });
    await expect(service.audio('b1', 'ltest')).resolves.toBeDefined();
  });
});

describe('ffmpegEncoder (SPEC-23, regla 7)', () => {
  it('si ffmpeg falla, sale WAV', async () => {
    const launch: Launcher = () => {
      throw new Error('no está');
    };
    const encoder = ffmpegEncoder({ bin: 'ffmpeg', format: 'mp3', launch });
    const audio = await encoder.encode(new Uint8Array([0, 0]), 22050);
    expect(audio.type).toBe('audio/wav');
    expect(Buffer.from(audio.bytes.subarray(0, 4)).toString()).toBe('RIFF');
  });
});
