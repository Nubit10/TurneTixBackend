import type { IncomingMessage } from 'node:http';
import { LoginLimiter } from '../../auth/helpers/login-limiter';
import { OwnPasswordBrake } from '../../auth/helpers/own-password-brake';
import { ipKey } from '../../doctor-access/helpers/pin-brake';
import {
  ConnectionsRegistry,
  MAX_SOCKETS_PER_NETWORK,
} from '../../integrations/ws/connections.registry';
import { clientIp } from '../../integrations/ws/integration.gateway';
import { InFlight } from './in-flight';
import { networkOf } from './network-of';
import { RateLimiter } from './rate-limiter';
import { GENERAL_LIMITS, waitForStream } from './request-throttle';

describe('la red de una dirección (SPEC-57)', () => {
  it('una IPv4 se cuenta completa, también escrita como IPv6', () => {
    expect(networkOf('190.1.2.3')).toBe('190.1.2.3');
    expect(networkOf('::ffff:190.1.2.3')).toBe('190.1.2.3');
    expect(networkOf(null)).toBeNull();
  });
  it('una IPv6, por su bloque: cambiar el final no da intentos nuevos', () => {
    const net = networkOf('2800:e2:180:1b00::1');
    expect(networkOf('2800:00e2:0180:1b00:ffff:1:2:3')).toBe(net);
    expect(networkOf('2800:e2:180:1b01::1')).not.toBe(net);
    expect(ipKey('2800:e2:180:1b00::9')).toBe(ipKey('2800:e2:180:1b00::1'));
    expect(networkOf('::1')).toBe('0:0:0:0::/64');
  });
});

describe('el ingreso (SPEC-57)', () => {
  const fail = (
    login: LoginLimiter,
    times: number,
    ip = (i: number) => `1.1.1.${i}`,
  ) => {
    for (let i = 0; i < times; i += 1) login.recordFailure('admin', ip(i));
  };

  it('muchas contraseñas a la vez para una cuenta: las que no caben esperan', async () => {
    const login = new LoginLimiter(new RateLimiter());
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const jobs = [1, 2, 3].map(() => login.verify('admin', () => gate));
    expect(login.check('admin', '1.1.1.1')).toBe('account_on_hold');
    expect(login.check('otra', '1.1.1.1')).toBe('allowed');
    open();
    await Promise.all(jobs);
    expect(login.check('admin', '1.1.1.1')).toBe('allowed');
  });

  it('nadie deja por fuera a otro: desde donde ya entró, sigue entrando', () => {
    const login = new LoginLimiter(new RateLimiter());
    login.recordSuccess('admin', '9.9.9.9');
    fail(login, 60);
    expect(login.check('admin', '8.8.8.8')).toBe('account_on_hold');
    expect(login.check('admin', '9.9.9.9')).toBe('allowed');
    fail(login, 8, () => '9.9.9.9');
    expect(login.check('admin', '9.9.9.9')).toBe('account_on_hold');
  });

  it('la contraseña actual, al cambiarla, también tiene freno', () => {
    const brake = new OwnPasswordBrake(new RateLimiter());
    for (let i = 0; i < 8; i += 1) brake.failed('u1');
    expect(() => brake.check('u1')).toThrow('muchas veces');
    expect(() => brake.check('u2')).not.toThrow();
    brake.succeeded('u1');
    expect(() => brake.check('u1')).not.toThrow();
  });
});

describe('los canales abiertos (SPEC-57)', () => {
  it('abrir canales en vivo sin parar tiene su propio cupo', () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < GENERAL_LIMITS.streamsPerIp; i += 1)
      expect(waitForStream(limiter, '1.1.1.1')).toBeNull();
    expect(waitForStream(limiter, '1.1.1.1')).toBeGreaterThan(0);
    expect(waitForStream(limiter, '1.1.1.2')).toBeNull();
  });

  it('WebSocket: tantos por red, y al salir se libera una sola vez', () => {
    const registry = new ConnectionsRegistry();
    const leaves = Array.from({ length: MAX_SOCKETS_PER_NETWORK }, () =>
      registry.enter('1.1.1.1'),
    );
    expect(leaves.every(Boolean)).toBe(true);
    expect(registry.enter('1.1.1.1')).toBeNull();
    expect(registry.enter('1.1.1.2')).not.toBeNull();
    leaves[0]!();
    leaves[0]!();
    expect(registry.enter('1.1.1.1')).not.toBeNull();
    expect(registry.enter('1.1.1.1')).toBeNull();
  });

  it('la dirección del cliente: la que escribe el proxy, nunca la del cliente', () => {
    const request = {
      headers: { 'x-forwarded-for': '6.6.6.6, 190.1.2.3' },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as IncomingMessage;
    expect(clientIp(request, true)).toBe('190.1.2.3');
    expect(clientIp(request, false)).toBe('127.0.0.1');
  });

  it('cuántos se comprueban ahora vuelve a cero aunque falle', async () => {
    const inFlight = new InFlight();
    await expect(
      inFlight.run('a', () => Promise.reject(new Error('x'))),
    ).rejects.toThrow('x');
    expect(inFlight.of('a')).toBe(0);
  });
});
