import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AuthSource } from '../../auth/interfaces/auth-source';
import { UserRole } from '../../auth/interfaces/user-role';
import {
  checkKeepsALocalAdmin,
  LAST_LOCAL_ADMIN,
} from '../../users/helpers/permission-policy';
import { httpLogin } from './http-login';
import {
  cleanProvider,
  type HttpLoginConfig,
  matches,
  mergeSecrets,
  ProviderConfigProblem,
} from './provider-config';

const base = {
  displayName: 'Salud Plus',
  config: {
    url: 'https://saludplus.example.com/api/login',
    body: '{ "usuario": "{{username}}", "clave": "{{password}}" }',
    success: { status: 200, path: '$.ok', equals: true },
    namePath: '$.data.nombre',
    active: { path: '$.data.estado', equals: 'ACTIVO' },
  },
};

const fieldOf = (input: unknown) => {
  try {
    cleanProvider(input);
    return null;
  } catch (error) {
    if (error instanceof ProviderConfigProblem) return error.field;
    throw error;
  }
};

describe('SPEC-33 · configuración del API de login', () => {
  it('acepta la configuración de ejemplo y pone lo de fábrica', () => {
    const clean = cleanProvider(base);
    expect(clean.kind).toBe('HTTP_LOGIN');
    expect(clean.isActive).toBe(true);
    expect(clean.config.method).toBe('POST');
    expect(clean.config.format).toBe('json');
    expect(clean.config.success.status).toEqual([200]);
    expect(clean.config.timeoutMs).toBe(8000);
    expect(clean.secrets).toBeNull();
  });

  it('el cuerpo necesita los dos marcadores y ninguno más', () => {
    const withBody = (body: string) => ({
      ...base,
      config: { ...base.config, body },
    });
    expect(fieldOf(withBody('{ "u": "{{username}}" }'))).toBe('config.body');
    expect(
      fieldOf(
        withBody(
          '{ "u": "{{username}}", "p": "{{password}}", "x": "{{date}}" }',
        ),
      ),
    ).toBe('config.body');
    expect(fieldOf(withBody('{ "u": {{username}}, "p": "{{password}}" '))).toBe(
      'config.body',
    );
  });

  it('rechaza campos de más, rutas mal escritas y códigos que no son 2xx', () => {
    expect(fieldOf({ ...base, extra: 1 })).toBe('extra');
    expect(
      fieldOf({ ...base, config: { ...base.config, namePath: 'data.nombre' } }),
    ).toBe('config.namePath');
    expect(
      fieldOf({
        ...base,
        config: { ...base.config, success: { status: [401] } },
      }),
    ).toBe('config.success.status');
    expect(
      fieldOf({
        ...base,
        config: { ...base.config, success: { path: '$.ok' } },
      }),
    ).toBe('config.success.equals');
    expect(
      fieldOf({ ...base, config: { ...base.config, url: 'ftp://x.com' } }),
    ).toBe('config.url');
    expect(
      fieldOf({
        ...base,
        config: { ...base.config, headers: { Host: 'otro' } },
      }),
    ).toBe('config.headers.Host');
  });

  it('las cabeceras secretas se juntan: vacía quita, ausente conserva', () => {
    const saved = { headers: { 'X-Api-Key': 'vieja', 'X-Otra': 'sigue' } };
    expect(
      mergeSecrets(saved, { headers: { 'x-api-key': 'nueva', 'X-Otra': '' } }),
    ).toEqual({ headers: { 'x-api-key': 'nueva' } });
    expect(mergeSecrets(saved, null)).toEqual(saved);
  });

  it('compara valores: texto sin mayúsculas, listas y booleanos', () => {
    expect(matches(true, true)).toBe(true);
    expect(matches('true', true)).toBe(true);
    expect(matches('Activo', 'ACTIVO')).toBe(true);
    expect(matches(1, ['1', 'A'])).toBe(true);
    expect(matches(false, true)).toBe(false);
    expect(matches(undefined, 'ACTIVO')).toBe(false);
    expect(matches({ a: 1 }, '[object Object]')).toBe(false);
  });
});

describe('SPEC-33 · llamada al API de login', () => {
  let server: Server;
  let url: string;
  let lastBody = '';
  let lastHeaders: Record<string, unknown> = {};

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        lastBody = body;
        lastHeaders = req.headers;
        const path = req.url ?? '';
        if (path === '/slow') return setTimeout(() => res.end('{}'), 1500);
        if (path === '/down') {
          res.statusCode = 502;
          return res.end('caído');
        }
        if (path === '/redirect') {
          res.statusCode = 302;
          res.setHeader('Location', 'https://otro.example.com');
          return res.end();
        }
        if (path === '/big') return res.end('x'.repeat(70 * 1024));
        const fields: Record<string, string> =
          path === '/form'
            ? Object.fromEntries(new URLSearchParams(body))
            : (JSON.parse(body || '{}') as Record<string, string>);
        res.setHeader('Content-Type', 'application/json');
        if (fields.clave !== 'secreta') {
          res.statusCode = 401;
          return res.end(JSON.stringify({ ok: false }));
        }
        res.end(
          JSON.stringify({
            ok: true,
            data: {
              nombre: 'Ana Pérez Gómez',
              estado: fields.usuario === 'retirado' ? 'RETIRADO' : 'ACTIVO',
            },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const config = (path = '/login', extra: Partial<HttpLoginConfig> = {}) =>
    ({
      ...cleanProvider({
        ...base,
        config: { ...base.config, url: `${url}${path}` },
      }).config,
      ...extra,
    }) as HttpLoginConfig;

  it('contraseña buena: entra con el nombre del otro sistema', async () => {
    const out = await httpLogin(
      config(),
      { headers: { 'X-Api-Key': 'llave' } },
      { username: 'ana', password: 'secreta' },
      true,
    );
    expect(out).toMatchObject({
      result: 'accepted',
      statusCode: 200,
      name: 'Ana Pérez Gómez',
      active: true,
    });
    expect(JSON.parse(lastBody)).toEqual({ usuario: 'ana', clave: 'secreta' });
    expect(lastHeaders['x-api-key']).toBe('llave');
  });

  it('escapa comillas en JSON y codifica en formulario', async () => {
    await httpLogin(config(), {}, { username: 'a"b', password: 'x' }, true);
    expect(JSON.parse(lastBody)).toEqual({ usuario: 'a"b', clave: 'x' });
    const form = await httpLogin(
      config('/form', {
        format: 'form',
        body: 'usuario={{username}}&clave={{password}}',
      }),
      {},
      { username: 'ana&x=1', password: 'secreta' },
      true,
    );
    expect(form.result).toBe('accepted');
    expect(new URLSearchParams(lastBody).get('usuario')).toBe('ana&x=1');
  });

  it('contraseña mala o cuenta retirada: rechazada', async () => {
    const bad = await httpLogin(
      config(),
      {},
      { username: 'ana', password: 'mala' },
      true,
    );
    expect(bad).toMatchObject({ result: 'rejected', statusCode: 401 });
    const retired = await httpLogin(
      config(),
      {},
      { username: 'retirado', password: 'secreta' },
      true,
    );
    expect(retired).toMatchObject({ result: 'rejected', active: false });
  });

  it('caído, lento, redirección o respuesta enorme: no disponible', async () => {
    const creds = { username: 'ana', password: 'secreta' };
    expect((await httpLogin(config('/down'), {}, creds, true)).result).toBe(
      'unavailable',
    );
    const slow = await httpLogin(
      config('/slow', { timeoutMs: 1000 }),
      {},
      creds,
      true,
    );
    expect(slow).toMatchObject({ result: 'unavailable', statusCode: null });
    expect((await httpLogin(config('/redirect'), {}, creds, true)).result).toBe(
      'unavailable',
    );
    const big = await httpLogin(
      config('/big', {
        success: { status: [200], path: null, equals: null },
        namePath: null,
        active: null,
      }),
      {},
      creds,
      true,
    );
    expect(big.result).toBe('unavailable');
  });

  it('fuera de dev: ni http ni direcciones internas', async () => {
    const creds = { username: 'ana', password: 'secreta' };
    const plain = await httpLogin(config(), {}, creds, false);
    expect(plain).toMatchObject({ result: 'unavailable' });
    const internal = await httpLogin(
      { ...config(), url: 'https://127.0.0.1/login' },
      {},
      creds,
      false,
    );
    expect(internal).toMatchObject({ result: 'unavailable' });
    if (internal.result === 'unavailable')
      expect(internal.reason).toMatch(/interna/);
  });
});

describe('SPEC-33 · siempre queda un administrador local (regla 1)', () => {
  const admin = (id: string, authSource = AuthSource.LOCAL) => ({
    id,
    role: UserRole.ADMIN,
    sections: null,
    isActive: true,
    authSource,
  });

  it('no deja pasar a EXTERNAL al último administrador local', () => {
    const a = admin('a');
    const b = admin('b', AuthSource.EXTERNAL);
    expect(
      checkKeepsALocalAdmin(a, { authSource: AuthSource.EXTERNAL }, [a, b]),
    ).toEqual({ reason: LAST_LOCAL_ADMIN, status: 400 });
    expect(checkKeepsALocalAdmin(a, { isActive: false }, [a, b])?.reason).toBe(
      LAST_LOCAL_ADMIN,
    );
  });

  it('con otro administrador local, sí', () => {
    const a = admin('a');
    const c = admin('c');
    expect(
      checkKeepsALocalAdmin(a, { authSource: AuthSource.EXTERNAL }, [a, c]),
    ).toBeNull();
    const ext = admin('e', AuthSource.EXTERNAL);
    expect(
      checkKeepsALocalAdmin(ext, { isActive: false }, [a, ext]),
    ).toBeNull();
  });
});
