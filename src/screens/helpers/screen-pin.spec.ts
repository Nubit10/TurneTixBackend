import {
  appVersionOf,
  createScreenToken,
  drawScreenPin,
  hashSecret,
  isEasyScreenPin,
  isValidScreenPin,
  newScreenName,
  publishedAppVersion,
  readScreenToken,
  shouldNoteConnection,
} from './screen-pin';

describe('PIN de los televisores', () => {
  it('forma: tres dígitos', () => {
    expect(isValidScreenPin('042')).toBe(true);
    expect(['42', '0420', '4a2', 42, null].some(isValidScreenPin)).toBe(false);
  });

  it('fáciles: iguales y escaleras', () => {
    for (const pin of ['000', '777', '012', '789', '987', '210'])
      expect(isEasyScreenPin(pin)).toBe(true);
    for (const pin of ['042', '135', '908'])
      expect(isEasyScreenPin(pin)).toBe(false);
  });

  it('el sorteo nunca da uno fácil y rellena con ceros', () => {
    const seq = [123, 111, 7];
    expect(drawScreenPin(() => seq.shift() as number)).toBe('007');
    for (let i = 0; i < 200; i++)
      expect(isEasyScreenPin(drawScreenPin())).toBe(false);
  });
});

describe('token del televisor', () => {
  it('se lee de vuelta y guarda solo la huella del secreto', () => {
    const { id, token, tokenHash } = createScreenToken();
    const read = readScreenToken(token);
    expect(read?.id).toBe(id);
    expect(hashSecret(read!.secret)).toBe(tokenHash);
    expect(token).not.toContain(tokenHash);
  });

  it('otra forma es que no hay token', () => {
    for (const v of [
      null,
      '',
      'abc',
      'x'.repeat(200),
      `${'a'.repeat(36)}.corto`,
    ])
      expect(readScreenToken(v)).toBeNull();
  });
});

describe('la app y las conexiones', () => {
  it('versión desde el User-Agent', () => {
    expect(appVersionOf('Mozilla/5.0 TurnosTV/1.0.3 Chrome')).toBe('1.0.3');
    expect(appVersionOf('Mozilla/5.0')).toBeNull();
  });

  it('versión publicada: solo https y un código positivo', () => {
    expect(
      publishedAppVersion({
        code: '7',
        version: ' 1.2 ',
        url: 'https://x/a.apk',
      }),
    ).toEqual({ versionCode: 7, version: '1.2', url: 'https://x/a.apk' });
    expect(publishedAppVersion({ code: 'x', url: 'http://x/a.apk' })).toEqual({
      versionCode: 0,
      version: null,
      url: null,
    });
  });

  it('nombre del que nace', () => expect(newScreenName(2)).toBe('Televisor 3'));

  it('anota como mucho una vez por minuto, o ya con otra versión', () => {
    const at = new Date(0);
    expect(
      shouldNoteConnection({ at: null, appVersion: null }, new Date(1), null),
    ).toBe(true);
    expect(
      shouldNoteConnection({ at, appVersion: '1' }, new Date(30_000), '1'),
    ).toBe(false);
    expect(
      shouldNoteConnection({ at, appVersion: '1' }, new Date(30_000), '2'),
    ).toBe(true);
    expect(
      shouldNoteConnection({ at, appVersion: '1' }, new Date(60_000), null),
    ).toBe(true);
  });
});

describe('freno de la puerta del televisor', () => {
  it('20 fallos por negocio frenan a los equipos nuevos; el de confianza sigue', () => {
    const { PinBrake, SCREEN_FAILS_PER_BUSINESS } = jest.requireActual<
      typeof import('../../doctor-access/helpers/pin-brake')
    >('../../doctor-access/helpers/pin-brake');
    const brake = new PinBrake(() => 0, {
      failsPerBusiness: SCREEN_FAILS_PER_BUSINESS,
    });
    brake.succeed('confianza');
    for (let i = 0; i < 19; i++) brake.fail('negocio', `nuevo-${i}`);
    expect(brake.waitFor('negocio', 'otro')).toBeNull();
    expect(brake.fail('negocio', 'nuevo-19').tripped).toBe('business');
    expect(brake.waitFor('negocio', 'otro')?.scope).toBe('business');
    expect(brake.waitFor('negocio', 'confianza')).toBeNull();
  });
});
