import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { databaseProblem } from './database-problem';
import {
  outgoingRequest,
  OutgoingTimeout,
  OutgoingTooBig,
} from './outgoing-request';
import {
  InternalAddressError,
  isPrivateIp,
  publicLookup,
} from './private-network';
import {
  databaseLimits,
  databaseSsl,
  listenHost,
  reviewSettings,
} from './startup';

describe('direcciones internas (SPEC-57)', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fe80::1%eth0',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'no-es-una-ip',
  ])('%s no se llama', (ip) => expect(isPrivateIp(ip)).toBe(true));

  it.each(['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
    '%s sí',
    (ip) => expect(isPrivateIp(ip)).toBe(false),
  );

  it('un nombre que lleva a la propia máquina se rechaza al conectar', async () => {
    const error = await new Promise((resolve) =>
      publicLookup('localhost', { all: true }, (e) => resolve(e)),
    );
    expect(error).toBeInstanceOf(InternalAddressError);
  });
});

describe('peticiones hacia afuera (SPEC-57)', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/mucho') return response.end('x'.repeat(5_000));
      if (request.url === '/nunca') return;
      if (request.url === '/gzip') {
        response.setHeader('Content-Encoding', 'gzip');
        return response.end(gzipSync('hola'));
      }
      if (request.url === '/bomba') {
        response.setHeader('Content-Encoding', 'gzip');
        return response.end(gzipSync('x'.repeat(100_000)));
      }
      if (request.url === '/otra') {
        response.statusCode = 302;
        response.setHeader('Location', 'http://169.254.169.254/');
        return response.end();
      }
      request.pipe(response);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  const call = (path: string, over = {}) =>
    outgoingRequest({
      method: 'POST',
      url: new URL(base + path),
      headers: {},
      body: 'cuerpo',
      timeoutMs: 2_000,
      maxBytes: 1_000,
      allowPrivate: true,
      ...over,
    });

  it('manda el cuerpo y lee la respuesta, también comprimida', async () => {
    expect(await call('/')).toMatchObject({ status: 200, text: 'cuerpo' });
    expect((await call('/gzip')).text).toBe('hola');
  });

  it('para una respuesta enorme, una comprimida que se infla y una que no llega', async () => {
    await expect(call('/mucho')).rejects.toBeInstanceOf(OutgoingTooBig);
    await expect(call('/bomba')).rejects.toBeInstanceOf(OutgoingTooBig);
    await expect(call('/nunca', { timeoutMs: 50 })).rejects.toBeInstanceOf(
      OutgoingTimeout,
    );
  });

  it('no sigue redirecciones, y con tope 0 solo mira el código', async () => {
    expect((await call('/otra')).status).toBe(302);
    expect(await call('/mucho', { maxBytes: 0 })).toMatchObject({
      status: 200,
      text: '',
    });
  });

  it('una dirección interna no se llama', async () => {
    await expect(call('/', { allowPrivate: false })).rejects.toBeInstanceOf(
      InternalAddressError,
    );
    const port = (server.address() as AddressInfo).port;
    await expect(
      call('/', {
        allowPrivate: false,
        url: new URL(`http://localhost:${port}/`),
      }),
    ).rejects.toBeInstanceOf(InternalAddressError);
  });
});

describe('lo que PostgreSQL rechaza por el dato (SPEC-57)', () => {
  it('es un 400, no una falla del servidor', () => {
    for (const code of ['22008', '22021', '22P02', '22003', '23502', '23503'])
      expect(databaseProblem({ code })).toBeInstanceOf(BadRequestException);
  });
  it('muy ocupado es un 503; lo demás sigue siendo del servidor', () => {
    expect(databaseProblem({ code: '40P01' })).toBeInstanceOf(
      ServiceUnavailableException,
    );
    for (const error of [{ code: '42P01' }, { code: 'ECONNREFUSED' }, null, 1])
      expect(databaseProblem(error)).toBeNull();
  });
});

describe('lo que se revisa al arrancar (SPEC-57)', () => {
  const read = (values: Record<string, string>) => (name: string) =>
    values[name];
  const ready = {
    STAGE: 'prod',
    JWT_SECRET: 'x'.repeat(48),
    SECRETS_KEY: 'y'.repeat(48),
    TRUST_PROXY: '1',
    CORS_ORIGINS: 'https://turnetix.com',
  };

  it('todo puesto: sin errores ni avisos', () =>
    expect(reviewSettings(read(ready))).toEqual({ errors: [], warnings: [] }));

  it('en producción una clave corta no deja arrancar; en desarrollo avisa', () => {
    expect(
      reviewSettings(read({ ...ready, JWT_SECRET: 'corta' })).errors,
    ).toHaveLength(1);
    const dev = reviewSettings(read({ STAGE: 'dev', JWT_SECRET: 'corta' }));
    expect(dev.errors).toEqual([]);
    expect(dev.warnings).toHaveLength(1);
  });

  it('avisa si falta el proxy, la clave de cifrado o si acepta cualquier origen', () =>
    expect(
      reviewSettings(
        read({
          STAGE: 'prod',
          JWT_SECRET: ready.JWT_SECRET,
          CORS_ORIGINS: '*',
        }),
      ).warnings,
    ).toHaveLength(3));

  it('SSL solo con la base en otro servidor, salvo que se diga otra cosa', () => {
    expect(databaseSsl(read({ STAGE: 'prod', DB_HOST: 'localhost' }))).toBe(
      false,
    );
    expect(
      databaseSsl(read({ STAGE: 'prod', DB_HOST: 'db.lejos.co' })),
    ).toEqual({ rejectUnauthorized: false });
    expect(databaseSsl(read({ STAGE: 'dev', DB_SSL: 'verificar' }))).toEqual({
      rejectUnauthorized: true,
    });
    expect(
      databaseSsl(read({ STAGE: 'prod', DB_HOST: 'db', DB_SSL: 'no' })),
    ).toBe(false);
  });

  it('en producción escucha solo en esta máquina', () => {
    expect(listenHost(read({ STAGE: 'prod' }))).toBe('127.0.0.1');
    expect(listenHost(read({ STAGE: 'prod', HOST: '0.0.0.0' }))).toBe(
      '0.0.0.0',
    );
    expect(listenHost(read({ STAGE: 'dev' }))).toBeUndefined();
    expect(databaseLimits(read({ DB_POOL: 'x' })).max).toBe(20);
  });
});
