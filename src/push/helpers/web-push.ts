/**
 * Web Push (SPEC-55): cifrar un aviso para un equipo (RFC 8291, `aes128gcm`) y
 * firmar quién lo manda (RFC 8292, VAPID). Funciones puras sobre `node:crypto`:
 * son dos operaciones cortas y no hace falta una dependencia.
 */
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign,
} from 'node:crypto';

const CURVE = 'prime256v1';
const RECORD_SIZE = 4096;
const PUBLIC_KEY_BYTES = 65;
const AUTH_BYTES = 16;
const PRIVATE_KEY_BYTES = 32;
/** Lo máximo que admite el RFC son 24 horas. */
const TOKEN_SECONDS = 12 * 60 * 60;

/** Los avisos solo salen hacia los servicios de los navegadores. */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^jmt17\.google\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export interface DeviceKeys {
  p256dh: string;
  auth: string;
}

const hmac = (key: Buffer, ...parts: Buffer[]) => {
  const mac = createHmac('sha256', key);
  for (const part of parts) mac.update(part);
  return mac.digest();
};

const text = (value: string) => Buffer.from(value, 'utf8');
const ONE = Buffer.from([1]);
/** Marca el final del último registro (RFC 8188). */
const LAST_RECORD = Buffer.from([2]);

export function newVapidKeys(): VapidKeys {
  const pair = createECDH(CURVE);
  const publicKey = pair.generateKeys();
  // `getPrivateKey` quita los ceros de la izquierda.
  const privateKey = Buffer.alloc(PRIVATE_KEY_BYTES);
  const raw = pair.getPrivateKey();
  raw.copy(privateKey, PRIVATE_KEY_BYTES - raw.length);
  return {
    publicKey: publicKey.toString('base64url'),
    privateKey: privateKey.toString('base64url'),
  };
}

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      PUSH_HOSTS.some((host) => host.test(url.hostname))
    );
  } catch {
    return false;
  }
}

export function areDeviceKeys({ p256dh, auth }: DeviceKeys): boolean {
  const key = Buffer.from(p256dh, 'base64url');
  return (
    key.length === PUBLIC_KEY_BYTES &&
    key[0] === 4 &&
    Buffer.from(auth, 'base64url').length === AUTH_BYTES
  );
}

/** Cifra el aviso para ese equipo. `fixed` solo lo usa la prueba del RFC. */
export function encryptForDevice(
  payload: string,
  device: DeviceKeys,
  fixed?: { salt: Buffer; privateKey: Buffer },
): Buffer {
  const devicePublic = Buffer.from(device.p256dh, 'base64url');
  const pair = createECDH(CURVE);
  if (fixed) pair.setPrivateKey(fixed.privateKey);
  else pair.generateKeys();
  const serverPublic = pair.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);

  const authKey = hmac(
    Buffer.from(device.auth, 'base64url'),
    pair.computeSecret(devicePublic),
  );
  const inputKey = hmac(
    authKey,
    text('WebPush: info\0'),
    devicePublic,
    serverPublic,
    ONE,
  );
  const key = hmac(salt, inputKey);
  const contentKey = hmac(
    key,
    text('Content-Encoding: aes128gcm\0'),
    ONE,
  ).subarray(0, 16);
  const nonce = hmac(key, text('Content-Encoding: nonce\0'), ONE).subarray(
    0,
    12,
  );

  const cipher = createCipheriv('aes-128-gcm', contentKey, nonce);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([
    salt,
    recordSize,
    Buffer.from([serverPublic.length]),
    serverPublic,
    cipher.update(text(payload)),
    cipher.update(LAST_RECORD),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/** La cabecera `Authorization` con la que el servidor dice quién es. */
export function vapidHeader(
  endpoint: string,
  subject: string,
  keys: VapidKeys,
  now = Date.now(),
): string {
  const publicKey = Buffer.from(keys.publicKey, 'base64url');
  const key = createPrivateKey({
    format: 'jwk',
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: publicKey.subarray(1, 33).toString('base64url'),
      y: publicKey.subarray(33).toString('base64url'),
      d: keys.privateKey,
    },
  });
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + TOKEN_SECONDS,
    sub: subject,
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), {
    key,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `vapid t=${unsigned}.${signature}, k=${keys.publicKey}`;
}
