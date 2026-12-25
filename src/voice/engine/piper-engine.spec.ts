import { EventEmitter } from 'node:events';
import { createPiperEngine } from './piper-engine';
import type { Launcher } from './process';
import { VoiceUnavailable } from './process';
import type { VoiceEngine } from './voice-engine';

/** Un Piper falso: responde cuando la prueba lo dice. */
class FakeChild extends EventEmitter {
  input = '';
  args: string[];
  killed: string[] = [];
  readonly stdout = new EventEmitter();
  readonly stdin = {
    end: (content: string | Uint8Array) => {
      this.input = String(content);
    },
    on: () => this.stdin,
  };
  constructor(args: string[]) {
    super();
    this.args = args;
  }
  kill(signal?: string) {
    this.killed.push(signal ?? 'SIGTERM');
    setImmediate(() => this.emit('close', null));
    return true;
  }
  answer(bytes = 4) {
    this.stdout.emit('data', Buffer.alloc(bytes, 1));
    this.emit('close', 0);
  }
}

function fake() {
  const children: FakeChild[] = [];
  const launch: Launcher = (_bin, args) => {
    const child = new FakeChild(args);
    children.push(child);
    return child;
  };
  return { children, launch };
}

const tick = () => new Promise((r) => setImmediate(r));
const S = { speed: 1, gender: 'female' as const };
const MODEL = { path: 'voz.onnx', sampleRate: 22050 };

function engineWith(launch: Launcher, extra = {}): VoiceEngine {
  return createPiperEngine({
    bin: 'piper',
    common: MODEL,
    launch,
    timeoutMs: 200,
    ...extra,
  });
}

describe('createPiperEngine (SPEC-23)', () => {
  it('sin Piper no está disponible y falla con VoiceUnavailable', async () => {
    const engine = createPiperEngine({ launch: fake().launch });
    expect(engine.available()).toBe(false);
    expect(engine.genders()).toEqual([]);
    await expect(engine.generate('hola', S, 'b1')).rejects.toBeInstanceOf(
      VoiceUnavailable,
    );
  });

  it('el texto va por stdin y la velocidad como length_scale', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch);
    const audio = engine.generate('María López', { ...S, speed: 1.25 }, 'b1');
    await tick();
    expect(children[0].input).toBe('María López');
    expect(children[0].args).toEqual([
      '--model',
      'voz.onnx',
      '--output_raw',
      '--length_scale',
      '0.80',
    ]);
    expect(children[0].args.join(' ')).not.toContain('María');
    children[0].answer();
    const done = await audio;
    expect(done.type).toBe('audio/wav');
    expect(done.bytes.byteLength).toBe(44 + 4);
  });

  it('veinte pedidos del mismo audio lanzan un solo Piper; luego sale de la caché', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch);
    const all = Array.from({ length: 20 }, () =>
      engine.generate('C 7', S, 'b1'),
    );
    await tick();
    expect(children).toHaveLength(1);
    children[0].answer();
    await Promise.all(all);
    await engine.generate('C 7', S, 'b1');
    expect(children).toHaveLength(1);
    expect(engine.cacheBytes()).toBeGreaterThan(0);
  });

  it('cada negocio tiene su caché y su cambio de día', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch);
    const a = engine.generate('C 7', S, 'b1');
    const b = engine.generate('C 7', S, 'b2');
    await tick();
    expect(children).toHaveLength(2);
    children.forEach((c) => c.answer());
    await Promise.all([a, b]);
    engine.clear('b1');
    engine.generate('C 7', S, 'b2').catch(() => {});
    engine.generate('C 7', S, 'b1').catch(() => {});
    await tick();
    expect(children).toHaveLength(3);
  });

  it('un llamado pasa antes que lo precalentado y lo precalentado nunca ocupa todo', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch);
    engine.warm('uno', S, 'b1');
    engine.warm('dos', S, 'b1');
    engine.warm('tres', S, 'b1');
    await tick();
    expect(children.map((c) => c.input)).toEqual(['uno']);
    const call = engine.generate('llamado', S, 'b1');
    await tick();
    expect(children.map((c) => c.input)).toEqual(['uno', 'llamado']);
    children[0].answer();
    await tick();
    // El llamado corre: lo precalentado espera a que Piper quede libre.
    expect(children).toHaveLength(2);
    children[1].answer();
    await call;
    await tick();
    expect(children.map((c) => c.input)).toEqual(['uno', 'llamado', 'dos']);
  });

  it('un llamado que encuentra su audio precalentándose lo sube de prioridad', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch);
    engine.warm('uno', S, 'b1');
    engine.warm('dos', S, 'b1');
    await tick();
    const call = engine.generate('dos', S, 'b1');
    await tick();
    expect(children.map((c) => c.input)).toEqual(['uno', 'dos']);
    children[1].answer();
    await expect(call).resolves.toBeDefined();
  });

  it('un Piper colgado se mata al vencer el plazo', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch, { timeoutMs: 30 });
    await expect(engine.generate('lento', S, 'b1')).rejects.toBeInstanceOf(
      VoiceUnavailable,
    );
    expect(children[0].killed).toEqual(['SIGTERM']);
  });

  it('el modelo sale del género; sin modelo propio, el común', async () => {
    const { children, launch } = fake();
    const engine = createPiperEngine({
      bin: 'piper',
      common: MODEL,
      byGender: { male: { path: 'hombre.onnx', sampleRate: 16000 } },
      launch,
      timeoutMs: 200,
    });
    expect(engine.genders()).toEqual(['female', 'male']);
    engine.generate('a', { speed: 1, gender: 'male' }, 'b1').catch(() => {});
    engine.generate('a', { speed: 1, gender: 'female' }, 'b1').catch(() => {});
    await tick();
    expect(children.map((c) => c.args[1])).toEqual(['hombre.onnx', 'voz.onnx']);
  });

  it('"Escuchar" no queda en la caché', async () => {
    const { children, launch } = fake();
    const engine = engineWith(launch);
    const audio = engine.probe('ejemplo', S);
    await tick();
    children[0].answer();
    await audio;
    expect(engine.cacheBytes()).toBe(0);
  });
});
