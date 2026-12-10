import { VoiceRegistry } from './voice-registry';

const CALL = {
  text: 'María López, consultorio número 3.',
  speed: 1,
  gender: 'female' as const,
};

describe('VoiceRegistry (SPEC-23)', () => {
  it('cada negocio ve solo sus llamados', () => {
    const registry = new VoiceRegistry();
    registry.remember('b1', 'l1', CALL);
    expect(registry.read('b1', 'l1')).toEqual(CALL);
    expect(registry.read('b2', 'l1')).toBeNull();
  });

  it('vence a los 10 minutos', () => {
    let now = 0;
    const registry = new VoiceRegistry(() => now);
    registry.remember('b1', 'l1', CALL);
    now = 10 * 60_000;
    expect(registry.read('b1', 'l1')).toBeNull();
  });

  it('guarda como mucho 300 por negocio: sale el más viejo', () => {
    const registry = new VoiceRegistry();
    for (let i = 0; i <= 300; i++) registry.remember('b1', `l${i}`, CALL);
    expect(registry.read('b1', 'l0')).toBeNull();
    expect(registry.read('b1', 'l300')).toEqual(CALL);
  });

  it('wait: entrega el llamado si se apunta a tiempo, y null si no', async () => {
    const registry = new VoiceRegistry();
    const soon = registry.wait('b1', 'l1', 1000);
    registry.remember('b1', 'l1', CALL);
    await expect(soon).resolves.toEqual(CALL);
    await expect(registry.wait('b1', 'nunca', 20)).resolves.toBeNull();
  });

  it('el cambio de día vacía solo ese negocio', () => {
    const registry = new VoiceRegistry();
    registry.remember('b1', 'l1', CALL);
    registry.remember('b2', 'l1', CALL);
    registry.clear('b1');
    expect(registry.read('b1', 'l1')).toBeNull();
    expect(registry.read('b2', 'l1')).toEqual(CALL);
  });
});
