import { EventEmitter } from 'node:events';
import { speakerFor } from '../../settings/helpers/speakers';
import { VoiceUnavailable } from './process';
import { supertonicSynthesizer } from './supertonic-engine';
import { createVoiceEngine } from './voice-engine';

interface Job {
  id: number;
  text: string;
  voice: string;
  speed: number;
}

/** Un motor falso: responde cuando la prueba lo dice. */
class FakeMotor extends EventEmitter {
  jobs: Job[] = [];
  killed = false;
  send(job: Job) {
    this.jobs.push(job);
  }
  kill() {
    this.killed = true;
  }
  answer(job: Job) {
    this.emit('message', { id: job.id, pcm: new Uint8Array(4) });
  }
}

function setup(timeoutMs = 200) {
  const motors: FakeMotor[] = [];
  const synthesizer = supertonicSynthesizer({
    launch: () => {
      const motor = new FakeMotor();
      motors.push(motor);
      queueMicrotask(() =>
        motor.emit('message', { ready: true, sampleRate: 44100 }),
      );
      return motor;
    },
    styleOf: (s) => speakerFor(s).style,
    genders: ['female', 'male'],
    timeoutMs,
  });
  return { motors, synthesizer };
}

const S = { speed: 1, gender: 'female' as const };
const tick = () => new Promise((r) => setImmediate(r));

describe('supertonicSynthesizer (SPEC-53)', () => {
  it('un solo motor para todos los audios, cada uno con su voz', async () => {
    const { motors, synthesizer } = setup();
    synthesizer.start();
    const first = synthesizer.synthesize('Ana', S);
    const second = synthesizer.synthesize('Luis', {
      ...S,
      speaker: 'andres',
    });
    await tick();
    expect(motors).toHaveLength(1);
    expect(motors[0].jobs.map((j) => j.voice)).toEqual(['F3', 'M4']);
    // Pueden terminar en otro orden.
    motors[0].answer(motors[0].jobs[1]);
    motors[0].answer(motors[0].jobs[0]);
    await expect(second).resolves.toMatchObject({ sampleRate: 44100 });
    await expect(first).resolves.toBeDefined();
  });

  it('si el motor se apaga, falla lo que esperaba y el próximo audio enciende otro', async () => {
    const { motors, synthesizer } = setup();
    const lost = synthesizer.synthesize('Ana', S);
    motors[0].emit('exit');
    await expect(lost).rejects.toBeInstanceOf(VoiceUnavailable);
    const next = synthesizer.synthesize('Ana', S);
    await tick();
    expect(motors).toHaveLength(2);
    motors[1].answer(motors[1].jobs[0]);
    await expect(next).resolves.toBeDefined();
  });

  it('tres fallos seguidos lo dejan apagado; uno bueno reinicia la cuenta', async () => {
    const { motors, synthesizer } = setup();
    const die = async () => {
      const lost = synthesizer.synthesize('Ana', S);
      motors.at(-1)!.emit('exit');
      await expect(lost).rejects.toBeInstanceOf(VoiceUnavailable);
    };
    await die();
    await die();
    const good = synthesizer.synthesize('Ana', S);
    motors.at(-1)!.answer(motors.at(-1)!.jobs[0]);
    await good;
    await die();
    await die();
    expect(synthesizer.available()).toBe(true);
    await die();
    expect(synthesizer.available()).toBe(false);
    expect(synthesizer.voiceOf(S)).toBeNull();
  });

  it('un motor colgado se mata', async () => {
    const { motors, synthesizer } = setup(20);
    await expect(synthesizer.synthesize('Ana', S)).rejects.toBeInstanceOf(
      VoiceUnavailable,
    );
    expect(motors[0].killed).toBe(true);
  });

  it('cambiar de voz cambia el audio; repetir la misma sale de la caché', async () => {
    const { motors, synthesizer } = setup();
    const engine = createVoiceEngine(synthesizer);
    const say = async (speaker: string) => {
      const audio = engine.generate('Ana', { ...S, speaker }, 'b1');
      await tick();
      motors[0].jobs.forEach((job) => motors[0].answer(job));
      return audio;
    };
    await say('sofia');
    await say('andres');
    await say('sofia');
    expect(motors[0].jobs.map((j) => j.voice)).toEqual(['F3', 'M4']);
  });

  it('"Escuchar" pasa antes que lo que se está preparando', async () => {
    const { motors, synthesizer } = setup();
    const engine = createVoiceEngine(synthesizer);
    for (const name of ['Ana', 'Luis', 'Eva']) engine.warm(name, S, 'b1');
    const heard = engine.probe('Ejemplo', S);
    await tick();
    expect(motors[0].jobs.map((j) => j.text)).toEqual(['Ana']);
    motors[0].answer(motors[0].jobs[0]);
    await tick();
    expect(motors[0].jobs.map((j) => j.text)).toEqual(['Ana', 'Ejemplo']);
    motors[0].answer(motors[0].jobs[1]);
    await expect(heard).resolves.toBeDefined();
  });
});
