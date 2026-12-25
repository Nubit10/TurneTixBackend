import { createPublicKey, verify } from 'node:crypto';
import {
  areDeviceKeys,
  encryptForDevice,
  isPushEndpoint,
  newVapidKeys,
  vapidHeader,
} from './web-push';

/** El ejemplo completo de la RFC 8291, sección 5. */
const RFC = {
  payload: 'When I grow up, I want to be a watermelon',
  device: {
    p256dh:
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  },
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

describe('Web Push (SPEC-55)', () => {
  it('cifra como el ejemplo de la RFC 8291', () => {
    const body = encryptForDevice(RFC.payload, RFC.device, {
      salt: Buffer.from(RFC.salt, 'base64url'),
      privateKey: Buffer.from(RFC.privateKey, 'base64url'),
    });
    expect(body.toString('base64url')).toBe(RFC.body);
  });

  it('cada aviso sale con una llave y una sal nuevas', () => {
    const [a, b] = [1, 2].map(() => encryptForDevice('hola', RFC.device));
    expect(a.equals(b)).toBe(false);
  });

  it('la firma se comprueba con la llave pública', () => {
    const keys = newVapidKeys();
    expect(Buffer.from(keys.privateKey, 'base64url')).toHaveLength(32);
    const header = vapidHeader(
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://ejemplo.com',
      keys,
      Date.parse('2026-12-24T15:00:00Z'),
    );
    const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(header) ?? [];
    expect(key).toBe(keys.publicKey);
    const [head, body, signature] = token.split('.');
    const raw = Buffer.from(keys.publicKey, 'base64url');
    const publicKey = createPublicKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: raw.subarray(1, 33).toString('base64url'),
        y: raw.subarray(33).toString('base64url'),
      },
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${head}.${body}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
    expect(JSON.parse(Buffer.from(body, 'base64url').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: Date.parse('2026-12-25T03:00:00Z') / 1000,
      sub: 'https://ejemplo.com',
    });
  });

  it('solo acepta los servicios de los navegadores', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
      'https://web.push.apple.com/x',
      'https://wns2-bn3p.notify.windows.com/w/?token=x',
    ])
      expect(isPushEndpoint(ok)).toBe(true);
    for (const bad of [
      'http://fcm.googleapis.com/x',
      'https://localhost/x',
      'https://169.254.169.254/x',
      'https://fcm.googleapis.com.malo.com/x',
      'https://malopush.apple.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://a@fcm.googleapis.com/x',
      'no es una dirección',
    ])
      expect(isPushEndpoint(bad)).toBe(false);
  });

  it('revisa las llaves del equipo', () => {
    expect(areDeviceKeys(RFC.device)).toBe(true);
    expect(areDeviceKeys({ ...RFC.device, auth: 'corta' })).toBe(false);
    expect(areDeviceKeys({ ...RFC.device, p256dh: 'corta' })).toBe(false);
  });
});
