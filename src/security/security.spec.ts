import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { UserRole } from '../auth/interfaces/user-role';
import { editNotes, ownPasswordNote } from '../users/helpers/account-audit';
import { SecurityEvent } from './entities/security-event.entity';
import { HeavyQueriesService } from './heavy-queries.service';
import { changedFields } from './helpers/changed-fields';
import { RateLimiter } from './helpers/rate-limiter';
import {
  GENERAL_LIMITS,
  waitForIp,
  waitForPerson,
} from './helpers/request-throttle';
import { detailWithoutSecrets, shouldSaveEvent } from './helpers/saved-events';
import {
  decryptWith,
  deriveKey,
  encryptWith,
  fingerprintWith,
} from './helpers/secrets';
import { EVENTS, SecurityEventType } from './interfaces/security-events';
import { SecurityEventsService } from './security-events.service';

describe('Lista blanca de eventos (C1, C4)', () => {
  it('guarda rellamados, retrocesos, consultorios y PIN', () => {
    for (const type of [
      EVENTS.TURNO_RECUPERADO,
      EVENTS.TURNO_RETROCEDIDO,
      EVENTS.CONSULTORIO_TEMPORAL_ASIGNADO,
      EVENTS.CONSULTORIO_TEMPORAL_CANCELADO,
      EVENTS.CONSULTORIOS_UNIFICADOS,
      EVENTS.PIN_ESCRITO,
      EVENTS.PIN_ASIGNADO,
      EVENTS.PIN_ACTIVADO,
      EVENTS.PIN_DESACTIVADO,
      EVENTS.PIN_ELIMINADO,
    ]) {
      expect(shouldSaveEvent({ type, success: true })).toBe(true);
    }
  });

  it('fuera de la lista no se guarda nada', () => {
    expect(
      shouldSaveEvent({ type: EVENTS.USUARIO_CREADO, success: true }),
    ).toBe(false);
    expect(shouldSaveEvent({ type: EVENTS.INICIO_SESION, success: true })).toBe(
      false,
    );
  });

  it('quién entró a otra sede y quién la ganó o perdió (SPEC-65)', () => {
    const saved = (type: SecurityEventType, detail?: object) =>
      shouldSaveEvent({ type, success: true, detail: { ...detail } });
    expect(saved(EVENTS.SEDE_ABIERTA)).toBe(true);
    expect(saved(EVENTS.USUARIO_ACTUALIZADO, { sede: 'quitada' })).toBe(true);
    expect(saved(EVENTS.USUARIO_ACTUALIZADO, { campos: ['rol'] })).toBe(false);
  });

  it('un fallo nunca se guarda, aunque su tipo esté en la lista', () => {
    expect(shouldSaveEvent({ type: EVENTS.PIN_ASIGNADO, success: false })).toBe(
      false,
    );
  });

  it('un llamado solo si fue fuera de orden de quien llegó tarde o antes de hora', () => {
    const call = (detail: Record<string, unknown>) =>
      shouldSaveEvent({ type: EVENTS.TURNO_LLAMADO, success: true, detail });
    expect(call({ fueraDeOrden: true, llegoTarde: true })).toBe(true);
    expect(call({ fueraDeOrden: true, antesDeHora: true })).toBe(true);
    expect(call({ fueraDeOrden: true })).toBe(false);
    expect(call({ llegoTarde: true })).toBe(false);
  });

  it('una ficha de profesional solo si es el cambio definitivo de consultorio', () => {
    const edit = (detail: Record<string, unknown>) =>
      shouldSaveEvent({
        type: EVENTS.PROFESIONAL_ACTUALIZADO,
        success: true,
        detail,
      });
    expect(edit({ origen: 'citas_definitivo' })).toBe(true);
    expect(edit({ origen: 'ficha_profesionales' })).toBe(true);
    expect(edit({ origen: 'otro' })).toBe(false);
    expect(edit({})).toBe(false);
  });
});

describe('Sin secretos en el detalle (C2)', () => {
  it('quita pin, token y contraseña a cualquier profundidad y en listas', () => {
    const clean = detailWithoutSecrets({
      pin: '123456',
      token: 'x',
      password: 'y',
      contrasena: 'z',
      cambio: { pinNuevo: '1', pinAnterior: '2', queda: 'si' },
      lista: [{ pin: '9', ok: 1 }, 'texto'],
      fecha: new Date(0),
    });
    expect(JSON.stringify(clean)).not.toMatch(
      /pin"|token|password|contrasena|123456/,
    );
    expect(clean).toMatchObject({
      cambio: { queda: 'si' },
      lista: [{ ok: 1 }, 'texto'],
    });
    expect(clean?.fecha).toBeInstanceOf(Date);
  });
});

describe('SecurityEventsService (C1, C3)', () => {
  const make = (save: jest.Mock) =>
    new SecurityEventsService({
      create: (x: unknown) => x,
      save,
    } as unknown as Repository<SecurityEvent>);

  it('escribe un evento de la lista blanca con su negocio y sin secretos', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    await make(save).record({
      businessId: 'b1',
      type: EVENTS.CONSULTORIOS_UNIFICADOS,
      success: true,
      detail: { pin: '1', principal: 'c1', extra: undefined },
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0] as [SecurityEvent])[0]).toMatchObject({
      businessId: 'b1',
      type: 'CONSULTORIOS_UNIFICADOS',
      detail: { principal: 'c1' },
    });
    expect(
      (save.mock.calls[0] as [SecurityEvent])[0].detail,
    ).not.toHaveProperty('pin');
  });

  it('no escribe lo que no está en la lista blanca ni los fallos', async () => {
    const save = jest.fn();
    const service = make(save);
    jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
    await service.record({
      businessId: 'b1',
      type: EVENTS.USUARIO_CREADO,
      success: true,
    });
    await service.record({
      businessId: 'b1',
      type: EVENTS.PIN_ASIGNADO,
      success: false,
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('si la base falla, no lanza', async () => {
    const service = make(jest.fn().mockRejectedValue(new Error('base caída')));
    const error = jest
      .spyOn(service['logger'], 'error')
      .mockImplementation(() => undefined);
    await expect(
      service.record({
        businessId: 'b1',
        type: EVENTS.PIN_ELIMINADO,
        success: true,
      }),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalled();
  });
});

describe('changedFields (C5)', () => {
  it('solo lo que cambió; listas iguales no cuentan', () => {
    expect(
      changedFields(
        { a: 1, b: ['x', 'y'], c: 'igual', d: null as string | null },
        { a: 2, b: ['x', 'y'], c: 'igual', d: 'nuevo' },
      ),
    ).toEqual({
      a: { before: 1, after: 2 },
      d: { before: null, after: 'nuevo' },
    });
  });
});

describe('Apuntes de cuentas', () => {
  const account = {
    id: 'u1',
    fullName: 'Ana Pérez',
    username: 'ana',
    role: UserRole.ADMISSIONS,
    area: null,
    isActive: true,
    sections: ['agenda'],
    roomId: null,
  };

  it('editar con renombrado y contraseña deja tres apuntes y nunca la contraseña', () => {
    const notes = editNotes(account, { ...account, username: 'ana.p' }, true);
    expect(notes.map((n) => n.type)).toEqual([
      EVENTS.USUARIO_ACTUALIZADO,
      EVENTS.USUARIO_RENOMBRADO,
      EVENTS.USUARIO_CONTRASENA_CAMBIADA,
    ]);
    expect(notes[1].detail).toMatchObject({
      username: { before: 'ana', after: 'ana.p' },
    });
    expect(JSON.stringify(notes)).not.toMatch(/password"|hash/i);
  });

  it('el cambio de la propia contraseña no lleva la contraseña', () => {
    expect(
      JSON.stringify(ownPasswordNote(account, false, 'contrasena_igual')),
    ).not.toMatch(/password"/);
  });
});

describe('RateLimiter (C6)', () => {
  it('no pasa del tope aunque lluevan identificadores nuevos', () => {
    const limiter = new RateLimiter(Date.now, 1000);
    for (let i = 0; i < 5000; i++) limiter.addFailure('login', `u${i}`, 60_000);
    expect(limiter.size).toBeLessThanOrEqual(1000);
  });

  it('sigue contando fallos después de hacer sitio', () => {
    const limiter = new RateLimiter(Date.now, 100);
    for (let i = 0; i < 500; i++)
      limiter.addFailure('relleno', `r${i}`, 60_000);
    for (let i = 0; i < 3; i++) limiter.addFailure('login', 'victima', 60_000);
    expect(limiter.isOverFailures('login', 'victima', 3)).toBe(true);
  });

  it('nunca desaloja las cuentas de todo el servidor (*_total)', () => {
    const limiter = new RateLimiter(Date.now, 100);
    for (let i = 0; i < 5; i++)
      limiter.addFailure('pin_total', 'servidor', 60_000);
    for (let i = 0; i < 1000; i++)
      limiter.addFailure('relleno', `r${i}`, 60_000);
    expect(limiter.isOverFailures('pin_total', 'servidor', 5)).toBe(true);
  });

  it('la ventana vence y un acierto limpia', () => {
    let now = 0;
    const limiter = new RateLimiter(() => now);
    limiter.addFailure('login', 'Ana', 1000);
    expect(limiter.isOverFailures('login', ' ana ', 1)).toBe(true);
    now = 1000;
    expect(limiter.isOverFailures('login', 'ana', 1)).toBe(false);
    limiter.addFailure('login', 'ana', 1000);
    limiter.clear('login', 'ana');
    expect(limiter.isOverFailures('login', 'ana', 1)).toBe(false);
  });
});

describe('Freno general (C7)', () => {
  it('la mutación 121 de una persona espera; sus lecturas no gastan ese cupo', () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < GENERAL_LIMITS.mutationsPerPerson; i++)
      expect(waitForPerson(limiter, 'user', 'u1')).toBeNull();
    expect(waitForPerson(limiter, 'user', 'u1')).toBeGreaterThan(0);
    expect(waitForPerson(limiter, 'user', 'u2')).toBeNull();
  });

  it('la mutación 601 de una IP espera, y las lecturas siguen hasta 3000', () => {
    const limiter = new RateLimiter();
    for (let i = 0; i < GENERAL_LIMITS.mutationsPerIp; i++)
      expect(waitForIp(limiter, '1.1.1.1', true)).toBeNull();
    expect(waitForIp(limiter, '1.1.1.1', true)).toBeGreaterThan(0);
    const reader = new RateLimiter();
    for (let i = 0; i < GENERAL_LIMITS.requestsPerIp; i++)
      expect(waitForIp(reader, '2.2.2.2', false)).toBeNull();
    expect(waitForIp(reader, '2.2.2.2', false)).toBeGreaterThan(0);
  });
});

describe('Consultas pesadas', () => {
  const service = (max = '1') =>
    new HeavyQueriesService(new RateLimiter(), {
      get: () => max,
    } as unknown as ConfigService);

  it('la que no cabe en el techo global recibe 503 sin esperar', async () => {
    const heavy = service('1');
    let release!: () => void;
    const first = heavy.run(
      'import',
      { userId: 'u1', ip: null },
      () => new Promise<void>((r) => (release = r)),
    );
    await expect(
      heavy.run('import', { userId: 'u2', ip: null }, () => Promise.resolve(1)),
    ).rejects.toMatchObject({
      status: 503,
    });
    release();
    await first;
    await expect(
      heavy.run('import', { userId: 'u2', ip: null }, () => Promise.resolve(1)),
    ).resolves.toBe(1);
  });

  it('la purga 11 de un usuario recibe 429', async () => {
    const heavy = service('4');
    for (let i = 0; i < 10; i++)
      await heavy.run('purge', { userId: 'u1', ip: null }, () =>
        Promise.resolve(i),
      );
    await expect(
      heavy.run('purge', { userId: 'u1', ip: null }, () => Promise.resolve(0)),
    ).rejects.toMatchObject({
      status: 429,
    });
  });
});

describe('Cifrado y huellas (C9)', () => {
  const key = deriveKey('secreto-de-prueba');

  it('ida y vuelta igual; dos cifrados distintos; no contiene el original', () => {
    const a = encryptWith(key, 'enlace-123');
    const b = encryptWith(key, 'enlace-123');
    expect(decryptWith(key, a)).toBe('enlace-123');
    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64').toString('utf8')).not.toContain(
      'enlace-123',
    );
  });

  it('texto o etiqueta manipulados, basura u otra clave → null', () => {
    const stored = Buffer.from(encryptWith(key, 'enlace-123'), 'base64');
    const body = Buffer.from(stored);
    body[body.length - 1] ^= 1;
    const tag = Buffer.from(stored);
    tag[14] ^= 1;
    expect(decryptWith(key, body.toString('base64'))).toBeNull();
    expect(decryptWith(key, tag.toString('base64'))).toBeNull();
    expect(decryptWith(key, 'no es un cifrado')).toBeNull();
    expect(
      decryptWith(deriveKey('otra'), stored.toString('base64')),
    ).toBeNull();
  });

  it('la huella depende de la clave', () => {
    expect(fingerprintWith(key, '123456')).toBe(fingerprintWith(key, '123456'));
    expect(fingerprintWith(key, '123456')).not.toBe(
      fingerprintWith(deriveKey('otra'), '123456'),
    );
  });
});
