import {
  backgroundKindOf,
  businessFolder,
  imageFormatOf,
  mediaFolder,
  signParams,
  videoFormatOf,
  videoUrls,
} from './media';

describe('carpetas del negocio', () => {
  it('usa el nombre, sin lo prohibido ni espacios de sobra', () => {
    expect(businessFolder('  Hospital  San José ', 'hsj')).toBe(
      'Hospital San José',
    );
    expect(businessFolder('Clínica A/B #2?', 'cab')).toBe('Clínica A B 2');
  });
  it('sin nada útil en el nombre, el código', () => {
    expect(businessFolder(' /// ', 'mi-codigo')).toBe('mi-codigo');
  });
  it('subcarpetas imagenes, videos y logo', () => {
    expect(mediaFolder('Prueba', 'p', 'images')).toBe('Prueba/imagenes');
    expect(mediaFolder('Prueba', 'p', 'videos')).toBe('Prueba/videos');
    expect(mediaFolder('Prueba', 'p', 'logo')).toBe('Prueba/logo');
  });
});

describe('firma de Cloudinary', () => {
  it('ordena las claves y añade el secreto (ejemplo de su documentación)', () => {
    expect(
      signParams(
        {
          timestamp: '1315060510',
          public_id: 'sample_image',
          eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
        },
        'abcd',
      ),
    ).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });
});

describe('tipo de imagen por sus bytes', () => {
  const bytes = (...values: number[]) => new Uint8Array(values);
  it('PNG, JPEG y WEBP', () => {
    expect(
      imageFormatOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)),
    ).toBe('png');
    expect(imageFormatOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpg');
    expect(
      imageFormatOf(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')),
    ).toBe('webp');
  });
  it('GIF, SVG, texto o vacío: null', () => {
    expect(imageFormatOf(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(imageFormatOf(new TextEncoder().encode('<svg xmlns='))).toBeNull();
    expect(imageFormatOf(new TextEncoder().encode('hola'))).toBeNull();
    expect(imageFormatOf(new Uint8Array())).toBeNull();
    expect(
      imageFormatOf(new TextEncoder().encode('RIFF\0\0\0\0WAVE')),
    ).toBeNull();
  });
});

describe('galería (SPEC-26)', () => {
  const ascii = (s: string) => new TextEncoder().encode(s);
  it('video por sus bytes: MP4, MOV y WEBM', () => {
    expect(videoFormatOf(ascii('\0\0\0\x20ftypisom\0\0'))).toBe('mp4');
    expect(videoFormatOf(ascii('\0\0\0\x14ftypqt  \0\0'))).toBe('mov');
    expect(videoFormatOf(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe(
      'webm',
    );
    expect(videoFormatOf(ascii('\x89PNG\r\n\x1a\n'))).toBeNull();
    expect(videoFormatOf(ascii('ftyp'))).toBeNull();
  });
  it('URLs del video para el TV y su póster', () => {
    expect(videoUrls('nube', 'Mi Negocio/videos/v-1', 7)).toEqual({
      url: 'https://res.cloudinary.com/nube/video/upload/q_auto,w_1920,c_limit/v7/Mi%20Negocio/videos/v-1.mp4',
      posterUrl:
        'https://res.cloudinary.com/nube/video/upload/so_0,q_auto,w_1920,c_limit/v7/Mi%20Negocio/videos/v-1.jpg',
    });
  });
  it('tipo del fondo', () => {
    expect(backgroundKindOf('')).toBeNull();
    expect(backgroundKindOf('none')).toBeNull();
    expect(
      backgroundKindOf('https://res.cloudinary.com/n/video/upload/v1/a.mp4'),
    ).toBe('video');
    expect(
      backgroundKindOf('https://res.cloudinary.com/n/image/upload/v1/a.png'),
    ).toBe('image');
    expect(backgroundKindOf('https://otro.com/video/a.mp4')).toBe('image');
  });
});
