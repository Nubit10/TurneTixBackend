import {
  cleanLayout,
  defaultLayout,
  isAdsOnly,
  defaultMedia,
  layoutOf,
  layoutProblem,
  mediaOf,
  mediaProblem,
  pickMedia,
  type ScreenLayout,
} from './screen-display';

const layout = (patch: Partial<ScreenLayout> = {}): ScreenLayout => ({
  ...defaultLayout(),
  ...patch,
});

describe('diseño de la pantalla (SPEC-31)', () => {
  it('el de fábrica es válido: turnos 8, video 4, imágenes escondida', () => {
    const d = defaultLayout();
    expect(layoutProblem(d)).toBeNull();
    expect(d.queue).toEqual({ visible: true, x: 0, y: 0, w: 8, h: 12 });
    expect(d.video).toEqual({ visible: true, x: 8, y: 0, w: 4, h: 12 });
    expect(d.images.visible).toBe(false);
  });

  it('regla 1: no se sale de la pantalla y va en enteros', () => {
    expect(
      layoutProblem(
        layout({ video: { visible: true, x: 9, y: 0, w: 4, h: 12 } }),
      ),
    ).toBe('La sección "Video" se sale de la pantalla.');
    expect(
      layoutProblem(
        layout({ queue: { visible: true, x: 0, y: 0, w: 7.5, h: 12 } }),
      ),
    ).toBe('La sección "Turnos" se sale de la pantalla.');
    expect(
      layoutProblem(
        layout({ images: { visible: false, x: -1, y: 0, w: 2, h: 2 } }),
      ),
    ).toBe('La sección "Imágenes" se sale de la pantalla.');
  });

  it('regla 2: tamaño mínimo de lo visible', () => {
    expect(
      layoutProblem(
        layout({
          queue: { visible: true, x: 0, y: 0, w: 3, h: 12 },
          video: { visible: true, x: 3, y: 0, w: 9, h: 12 },
        }),
      ),
    ).toBe('La sección "Turnos" es muy pequeña (mínimo 4 × 4 cuadros).');
    expect(
      layoutProblem(
        layout({
          video: { visible: true, x: 8, y: 0, w: 1, h: 12 },
        }),
      ),
    ).toBe('La sección "Video" es muy pequeña (mínimo 2 × 2 cuadros).');
    // Escondida, su tamaño no importa.
    expect(
      layoutProblem(
        layout({ images: { visible: false, x: 0, y: 0, w: 1, h: 1 } }),
      ),
    ).toBeNull();
  });

  it('SPEC-35 regla 1: turnos se esconde; al menos una visible', () => {
    const ads = layout({
      queue: { ...defaultLayout().queue, visible: false },
      video: { visible: true, x: 0, y: 0, w: 12, h: 12 },
    });
    expect(layoutProblem(ads)).toBeNull();
    expect(isAdsOnly(ads)).toBe(true);
    expect(isAdsOnly(defaultLayout())).toBe(false);
    expect(
      layoutProblem(
        layout({
          queue: { ...defaultLayout().queue, visible: false },
          video: { ...defaultLayout().video, visible: false },
        }),
      ),
    ).toBe('La pantalla tiene que mostrar al menos una sección.');
  });

  it('SPEC-35 reglas 2 y 3: showHeader booleano; lo viejo sin él = true', () => {
    expect(defaultLayout().showHeader).toBe(true);
    expect(
      layoutProblem({
        ...defaultLayout(),
        showHeader: 'no' as unknown as boolean,
      }),
    ).toBe('"Mostrar encabezado" debe ser sí o no.');
    const { showHeader: _drop, ...old } = defaultLayout();
    void _drop;
    expect(layoutOf(old)).toEqual(defaultLayout());
    expect(layoutOf({ ...defaultLayout(), showHeader: false }).showHeader).toBe(
      false,
    );
    expect(cleanLayout(old).showHeader).toBe(true);
  });

  it('regla 4: las visibles no se montan; las escondidas no cuentan', () => {
    expect(
      layoutProblem(
        layout({ images: { visible: true, x: 7, y: 6, w: 4, h: 6 } }),
      ),
    ).toBe(
      'Las secciones "Turnos" y "Imágenes" se montan. Muévelas para que no se toquen.',
    );
    expect(
      layoutProblem(
        layout({
          video: { visible: true, x: 8, y: 0, w: 4, h: 6 },
          images: { visible: true, x: 8, y: 6, w: 4, h: 6 },
        }),
      ),
    ).toBeNull();
  });

  it('lo guardado dañado vuelve al de fábrica', () => {
    expect(layoutOf(null)).toEqual(defaultLayout());
    expect(layoutOf({ queue: 1 })).toEqual(defaultLayout());
    expect(mediaOf(null)).toEqual(defaultMedia());
    expect(mediaOf({ slideSeconds: 999, videoMuted: false }).slideSeconds).toBe(
      8,
    );
    expect(mediaOf({ videoMuted: false }).videoMuted).toBe(false);
  });

  it('regla 5 y 6: contenido de la galería, sin repetir, segundos válidos', () => {
    const gallery = { videos: new Set(['V1', 'V2']), images: new Set(['I1']) };
    const base = defaultMedia();
    expect(mediaProblem(base, gallery)).toBeNull();
    expect(mediaProblem({ ...base, videoIds: ['V1', 'V1'] }, gallery)).toBe(
      'Un video aparece dos veces.',
    );
    expect(mediaProblem({ ...base, imageIds: ['V1'] }, gallery)).toBe(
      'Una de las imágenes elegidas ya no está en la galería. Recarga la página.',
    );
    expect(mediaProblem({ ...base, slideSeconds: 2 }, gallery)).toBe(
      'El tiempo de cada imagen va de 3 a 120 segundos.',
    );
    expect(mediaProblem({ ...base, videoIds: [] }, gallery)).toBeNull();
  });

  it('regla 7: lo borrado de la galería desaparece; null = todo, en su orden', () => {
    const gallery = [{ id: 'A' }, { id: 'B' }, { id: 'C' }];
    expect(pickMedia(null, gallery).map((g) => g.id)).toEqual(['A', 'B', 'C']);
    expect(pickMedia(['C', 'X', 'A'], gallery).map((g) => g.id)).toEqual([
      'C',
      'A',
    ]);
  });
});
