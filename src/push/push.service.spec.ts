import type { Repository } from 'typeorm';
import type { SecretsService } from '../security/secrets.service';
import type { PushKey } from './entities/push-key.entity';
import type { PushSubscription } from './entities/push-subscription.entity';
import { newVapidKeys } from './helpers/web-push';
import { PushService } from './push.service';

jest.mock('node:timers/promises', () => ({
  setTimeout: jest.fn().mockResolvedValue(undefined),
}));

const KEYS = newVapidKeys();
const DEVICE = {
  id: 'd1',
  endpoint: 'https://fcm.googleapis.com/fcm/send/x',
  p256dh: newVapidKeys().publicKey,
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  site: 'https://ejemplo.com',
} as PushSubscription;
const NOTICE = { title: 'Ticket nuevo', body: 'x', url: '/', tag: 't' };

/** `answers`: lo que responde el servicio en cada intento. */
function setup(...answers: (number | Error)[]) {
  const devices = {
    find: jest.fn().mockResolvedValue([DEVICE]),
    findBy: jest.fn().mockResolvedValue([DEVICE]),
    delete: jest.fn().mockResolvedValue({}),
    update: jest.fn().mockResolvedValue({}),
  };
  const service = new PushService(
    {
      findOneBy: () =>
        Promise.resolve({ publicKey: KEYS.publicKey, privateKeyEncrypted: '' }),
    } as unknown as Repository<PushKey>,
    devices as unknown as Repository<PushSubscription>,
    { decrypt: () => KEYS.privateKey } as unknown as SecretsService,
  );
  jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    const answer = answers.shift() ?? 201;
    return answer instanceof Error
      ? Promise.reject(answer)
      : Promise.resolve(new Response(null, { status: answer }));
  });
  return { service, devices, fetchMock };
}

describe('avisos al dueño (SPEC-58)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('un fallo pasajero no pierde el aviso', async () => {
    const { service, devices, fetchMock } = setup(new Error('sin red'), 503);
    await service.notifyOwners(NOTICE);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(devices.update).toHaveBeenCalledTimes(1);
  });

  it('deja de insistir al tercer intento, sin lanzar', async () => {
    const { service, devices, fetchMock } = setup(500, 429, 500, 201);
    await expect(service.notifyOwners(NOTICE)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(devices.update).not.toHaveBeenCalled();
  });

  it('un equipo que ya no existe se quita y no se repite', async () => {
    const { service, devices, fetchMock } = setup(410);
    await service.notifyOwners(NOTICE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(devices.delete).toHaveBeenCalledWith({ id: 'd1' });
  });

  it('lo que está mal pedido no se repite', async () => {
    const { service, fetchMock } = setup(403);
    await service.notifyOwners(NOTICE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('la prueba del panel responde al primer intento', async () => {
    const { service, fetchMock } = setup(500);
    await expect(service.test('u1')).resolves.toEqual({ sent: 0, failed: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('el aviso espera una semana a un equipo apagado', async () => {
    const { service, fetchMock } = setup(201);
    await service.notifyOwners(NOTICE);
    const headers = fetchMock.mock.calls[0][1]?.headers;
    expect(headers).toMatchObject({ TTL: '604800', Urgency: 'high' });
  });
});
