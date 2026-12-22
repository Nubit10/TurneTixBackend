import { BlockHistory, PinAttempts } from './block-history';
import { DeviceBlocks, PinHints, TrustedIps } from './device-blocks';
import { deviceName, networkOf, type Trace } from './device-trace';
import { isSimilarPin, onlySimilarTo } from './similar-pin';

const MIN = 60_000;
const HOUR = 60 * MIN;
const trace = (code = 'ABC123'): Trace => ({
  device: 'Windows 10 · Chrome 130',
  code,
  network: 'local',
  location: 'Red local',
});
const newBlock = (
  now: number,
  over: Partial<{ businessId: string; deviceKey: string; code: string }> = {},
) => ({
  businessId: over.businessId ?? 'b1',
  gate: 'doctor' as const,
  deviceKey: over.deviceKey ?? 'device-1',
  ip: '10.0.0.5',
  from: now,
  until: now + 5 * MIN,
  identification: null,
  looksLike: null,
  trace: trace(over.code),
});

describe('rastro del equipo', () => {
  it('lee sistema y navegador del User-Agent', () => {
    expect(
      deviceName(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      ),
    ).toBe('Windows 10 · Chrome 130');
    expect(
      deviceName(
        'Mozilla/5.0 (Linux; Android 12; TV; wv) AppleWebKit/537.36 Version/4.0 Chrome/120.0 Safari/537.36',
      ),
    ).toBe('Android 12 · WebView 120');
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0) Edg/129.0')).toBe(
      'Windows 10 · Edge 129',
    );
    expect(deviceName(null)).toBe('Equipo desconocido');
  });

  it('red: privada local, de confianza probable, otra fuera, inválida desconocida', () => {
    const trusted = (ip: string) => ip === '181.1.1.1';
    expect(networkOf('192.168.1.4', trusted).network).toBe('local');
    expect(networkOf('::ffff:10.1.2.3', trusted).network).toBe('local');
    expect(networkOf('::1', trusted).network).toBe('local');
    expect(networkOf('181.1.1.1', trusted)).toEqual({
      network: 'probable',
      location: 'Probablemente del negocio',
    });
    expect(networkOf('8.8.8.8', trusted).network).toBe('outside');
    expect(networkOf(null, trusted).network).toBe('unknown');
    expect(networkOf('no-ip', trusted).network).toBe('unknown');
  });

  it('la IP de confianza vence a los 7 días y es por negocio', () => {
    const ips = new TrustedIps();
    ips.note('b1', '181.1.1.1', 0);
    expect(ips.has('b1', '181.1.1.1', 7 * 24 * HOUR)).toBe(true);
    expect(ips.has('b1', '181.1.1.1', 7 * 24 * HOUR + 1)).toBe(false);
    expect(ips.has('b2', '181.1.1.1', 0)).toBe(false);
  });
});

describe('PIN parecido', () => {
  it('una cifra distinta o dos vecinas cambiadas; dos distintas, no', () => {
    expect(isSimilarPin('123457', '123456')).toBe(true);
    expect(isSimilarPin('123465', '123456')).toBe(true);
    expect(isSimilarPin('124356', '123456')).toBe(true);
    expect(isSimilarPin('163254', '123456')).toBe(false);
    expect(isSimilarPin('123400', '123456')).toBe(false);
    expect(isSimilarPin('123456', '123456')).toBe(false);
  });

  it('solo si se parece a UN médico', () => {
    const one = [
      { name: 'Ana', pin: '482913' },
      { name: 'Luis', pin: '771100' },
    ];
    expect(onlySimilarTo('482914', one)).toBe('Ana');
    const two = [
      { name: 'Ana', pin: '482913' },
      { name: 'Luis', pin: '482915' },
    ];
    expect(onlySimilarTo('482914', two)).toBeNull();
    expect(onlySimilarTo('000000', one)).toBeNull();
    expect(onlySimilarTo('48291', one)).toBeNull();
  });

  it('la pista se queda con el de más intentos; con empate, ninguno', () => {
    const hints = new PinHints();
    hints.note('k', 'Ana');
    hints.note('k', 'Luis');
    expect(hints.best('k')).toBeNull();
    hints.note('k', 'Ana');
    expect(hints.best('k')).toBe('Ana');
    hints.forget('k');
    expect(hints.best('k')).toBeNull();
  });
});

describe('bloqueos de equipo', () => {
  it('bloquea una vez, se ve en su negocio y vence solo', () => {
    const blocks = new DeviceBlocks();
    const block = blocks.block(newBlock(0), 0);
    expect(block?.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(block).not.toHaveProperty('deviceKey');
    expect(blocks.block(newBlock(MIN), MIN)).toBeNull();
    expect(blocks.active('b1', MIN)).toHaveLength(1);
    expect(blocks.active('b2', MIN)).toHaveLength(0);
    expect(blocks.active('b1', 5 * MIN)).toHaveLength(0);
  });

  it('desbloquear es idempotente y no sirve desde otro negocio', () => {
    const blocks = new DeviceBlocks();
    const block = blocks.block(newBlock(0), 0)!;
    expect(blocks.unlock(block.id, 'b2', MIN)).toBeNull();
    const first = blocks.unlock(block.id, 'b1', MIN);
    expect(first).toMatchObject({ deviceKey: 'device-1', already: false });
    expect(blocks.unlock(block.id, 'b1', MIN)?.already).toBe(true);
    expect(blocks.active('b1', MIN)).toHaveLength(0);
    // Levantado, el mismo equipo se puede volver a bloquear.
    expect(blocks.block(newBlock(2 * MIN), 2 * MIN)).not.toBeNull();
    expect(blocks.unlock('x'.repeat(22), 'b1', MIN)).toBeNull();
  });
});

describe('historial de bloqueos', () => {
  it('cuenta las veces del mismo navegador, quién lo levantó y quién entró después', () => {
    const history = new BlockHistory();
    const blocks = new DeviceBlocks();
    const a = blocks.block(newBlock(0), 0)!;
    history.add(a);
    history.unlocked(a.id, { by: 'Admin', at: MIN });
    blocks.unlock(a.id, 'b1', MIN);
    const b = blocks.block(newBlock(10 * MIN), 10 * MIN)!;
    history.add(b);
    history.add(
      blocks.block(
        newBlock(10 * MIN, { deviceKey: 'other', code: 'ZZZ999' }),
        10 * MIN,
      )!,
    );
    history.entered(
      { businessId: 'b1', gate: 'doctor', code: 'ABC123', name: 'Ana' },
      20 * MIN,
    );

    const rows = history.list({ businessId: 'b1', from: 0, limit: 100 });
    expect(rows).toHaveLength(3);
    const mine = rows.filter((r) => r.trace.code === 'ABC123');
    expect(mine.map((r) => r.timesBlocked)).toEqual([2, 2]);
    expect(mine[1].unlock).toEqual({ by: 'Admin', at: MIN });
    expect(mine.every((r) => r.enteredAfter?.name === 'Ana')).toBe(true);
    expect(
      rows.find((r) => r.trace.code === 'ZZZ999')?.enteredAfter,
    ).toBeNull();
    expect(
      history.list({ businessId: 'b2', from: 0, limit: 100 }),
    ).toHaveLength(0);
  });

  it('"después entró" no se anota pasadas 12 horas', () => {
    const history = new BlockHistory();
    history.add(new DeviceBlocks().block(newBlock(0), 0)!);
    history.entered(
      { businessId: 'b1', gate: 'doctor', code: 'ABC123', name: 'Ana' },
      13 * HOUR,
    );
    expect(
      history.list({ businessId: 'b1', from: 0, limit: 10 })[0].enteredAfter,
    ).toBeNull();
  });
});

describe('intentos por equipo', () => {
  const fail = (code = 'ABC123', ip = '10.0.0.5') => ({
    businessId: 'b1',
    gate: 'doctor' as const,
    trace: trace(code),
    ip,
    looksLike: null,
    identification: null,
  });

  it('varios fallos del mismo equipo son una fila; dos equipos, dos, el último arriba', () => {
    const attempts = new PinAttempts();
    attempts.fail(fail(), 0);
    attempts.fail(fail('ABC123', '10.0.0.6'), MIN);
    attempts.fail(fail('ZZZ999'), 2 * MIN);
    const rows = attempts.list(
      { businessId: 'b1', from: 0, limit: 100 },
      3 * MIN,
    );
    expect(rows.map((r) => r.lastAttempt)).toEqual([2 * MIN, MIN]);
    // SPEC-42: cada equipo con su clave al azar, sin el código del navegador.
    expect(rows[0].key).not.toBe(rows[1].key);
    expect(JSON.stringify(rows)).not.toMatch(/ABC123|ZZZ999/);
    expect(rows[1]).toMatchObject({
      failedAttempts: 2,
      ip: '10.0.0.6',
      ipCount: 2,
      blockedNow: false,
    });
  });

  it('bloqueo, desbloqueo y acierto posterior', () => {
    const attempts = new PinAttempts();
    attempts.fail(fail(), 0);
    const block = new DeviceBlocks().block(newBlock(0), 0)!;
    attempts.blocked(block);
    let row = attempts.list({ businessId: 'b1', from: 0, limit: 10 }, MIN)[0];
    expect(row).toMatchObject({ blockedNow: true, timesBlocked: 1 });
    attempts.unlocked(block, { by: 'Admin', at: MIN });
    attempts.entered(
      { businessId: 'b1', gate: 'doctor', code: 'ABC123', name: 'Ana' },
      2 * MIN,
    );
    row = attempts.list({ businessId: 'b1', from: 0, limit: 10 }, 2 * MIN)[0];
    expect(row).toMatchObject({
      blockedNow: false,
      identification: 'Ana',
      unlock: { by: 'Admin' },
    });
    expect(row.enteredAfter?.name).toBe('Ana');
    // Vuelve a fallar: ese "después entró" ya no explica el último intento.
    attempts.fail(fail(), 3 * MIN);
    row = attempts.list({ businessId: 'b1', from: 0, limit: 10 }, 3 * MIN)[0];
    expect(row.enteredAfter).toBeNull();
  });

  it('no responde más atrás de 72 horas', () => {
    const attempts = new PinAttempts();
    attempts.fail(fail(), 0);
    expect(
      attempts.list({ businessId: 'b1', from: 0, limit: 10 }, 73 * HOUR),
    ).toHaveLength(0);
  });
});
