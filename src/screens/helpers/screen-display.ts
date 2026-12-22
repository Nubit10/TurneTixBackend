/**
 * EL DISEÑO DE LA PANTALLA DE UN TELEVISOR (SPEC-31). Puro.
 *
 * Debajo del encabezado fijo hay un área de 12 × 12 cuadros con tres
 * secciones: Turnos (`queue`), Video (`video`) e Imágenes (`images`). Cada una
 * es un rectángulo de cuadros enteros y se puede esconder, mientras quede al
 * menos una visible (SPEC-35). Sin Turnos, el televisor es de publicidad.
 * El encabezado se puede esconder (`showHeader`, SPEC-35).
 */

export const GRID = 12;

export type RegionKey = 'queue' | 'video' | 'images';

export const REGION_KEYS: readonly RegionKey[] = ['queue', 'video', 'images'];

export const REGION_NAMES: Record<RegionKey, string> = {
  queue: 'Turnos',
  video: 'Video',
  images: 'Imágenes',
};

/** Mínimo de una sección visible (regla 2). */
export const MIN_SIZE: Record<RegionKey, number> = {
  queue: 4,
  video: 2,
  images: 2,
};

export interface Region {
  visible: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScreenLayout extends Record<RegionKey, Region> {
  /** SPEC-35: encabezado (logo, nombre, reloj). Falta en lo guardado = true. */
  showHeader: boolean;
}

export const NOTHING_VISIBLE =
  'La pantalla tiene que mostrar al menos una sección.';
export const BAD_HEADER = '"Mostrar encabezado" debe ser sí o no.';

/** Lo que se guarda del contenido. null = todos los de la galería. */
export interface StoredMedia {
  videoIds: string[] | null;
  imageIds: string[] | null;
  slideSeconds: number;
  videoMuted: boolean;
}

export const SLIDE_MIN = 3;
export const SLIDE_MAX = 120;

/** D5: como la pantalla de hoy. */
export const defaultLayout = (): ScreenLayout => ({
  queue: { visible: true, x: 0, y: 0, w: 8, h: 12 },
  video: { visible: true, x: 8, y: 0, w: 4, h: 12 },
  images: { visible: false, x: 8, y: 6, w: 4, h: 6 },
  showHeader: true,
});

/** SPEC-35: sin Turnos, el televisor es solo de publicidad. */
export const isAdsOnly = (layout: ScreenLayout): boolean =>
  !layout.queue.visible;

export const defaultMedia = (): StoredMedia => ({
  videoIds: null,
  imageIds: null,
  slideSeconds: 8,
  videoMuted: true,
});

const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v);

const overlaps = (a: Region, b: Region) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** El problema del diseño (reglas 1–4 de SPEC-31 y 1–2 de SPEC-35), o null. */
export function layoutProblem(layout: ScreenLayout): string | null {
  for (const key of REGION_KEYS) {
    const r = layout[key];
    const name = REGION_NAMES[key];
    if (
      !r ||
      typeof r.visible !== 'boolean' ||
      ![r.x, r.y, r.w, r.h].every(isInt) ||
      r.x < 0 ||
      r.y < 0 ||
      r.w < 1 ||
      r.h < 1 ||
      r.x + r.w > GRID ||
      r.y + r.h > GRID
    )
      return `La sección "${name}" se sale de la pantalla.`;
  }
  if (typeof layout.showHeader !== 'boolean') return BAD_HEADER;
  if (!REGION_KEYS.some((k) => layout[k].visible)) return NOTHING_VISIBLE;
  for (const key of REGION_KEYS) {
    const r = layout[key];
    const min = MIN_SIZE[key];
    if (r.visible && (r.w < min || r.h < min))
      return `La sección "${REGION_NAMES[key]}" es muy pequeña (mínimo ${min} × ${min} cuadros).`;
  }
  const visible = REGION_KEYS.filter((k) => layout[k].visible);
  for (let i = 0; i < visible.length; i += 1)
    for (let j = i + 1; j < visible.length; j += 1)
      if (overlaps(layout[visible[i]], layout[visible[j]]))
        return `Las secciones "${REGION_NAMES[visible[i]]}" y "${REGION_NAMES[visible[j]]}" se montan. Muévelas para que no se toquen.`;
  return null;
}

/** Solo las claves conocidas: lo que se guarda. Sin `showHeader` = true. */
export function cleanLayout(
  layout: Omit<ScreenLayout, 'showHeader'> & { showHeader?: unknown },
): ScreenLayout {
  const pick = (r: Region): Region => ({
    visible: r.visible,
    x: r.x,
    y: r.y,
    w: r.w,
    h: r.h,
  });
  return {
    queue: pick(layout.queue),
    video: pick(layout.video),
    images: pick(layout.images),
    showHeader: (layout.showHeader ?? true) as boolean,
  };
}

/** Lo guardado, o el de fábrica si falta o se dañó. Nunca null. */
export function layoutOf(stored: unknown): ScreenLayout {
  if (!stored || typeof stored !== 'object') return defaultLayout();
  try {
    const layout = cleanLayout(stored as ScreenLayout);
    return layoutProblem(layout) ? defaultLayout() : layout;
  } catch {
    return defaultLayout();
  }
}

/** Lo guardado del contenido, o el de fábrica. Nunca null. */
export function mediaOf(stored: unknown): StoredMedia {
  const base = defaultMedia();
  if (!stored || typeof stored !== 'object') return base;
  const m = stored as Partial<StoredMedia>;
  const ids = (v: unknown) =>
    Array.isArray(v) && v.every((i) => typeof i === 'string') ? v : null;
  return {
    videoIds: ids(m.videoIds),
    imageIds: ids(m.imageIds),
    slideSeconds:
      isInt(m.slideSeconds) &&
      m.slideSeconds >= SLIDE_MIN &&
      m.slideSeconds <= SLIDE_MAX
        ? m.slideSeconds
        : base.slideSeconds,
    videoMuted:
      typeof m.videoMuted === 'boolean' ? m.videoMuted : base.videoMuted,
  };
}

/** Regla 5: sin repetir y todos de la galería, del tipo correcto. */
export function mediaProblem(
  media: StoredMedia,
  gallery: { videos: ReadonlySet<string>; images: ReadonlySet<string> },
): string | null {
  if (
    !isInt(media.slideSeconds) ||
    media.slideSeconds < SLIDE_MIN ||
    media.slideSeconds > SLIDE_MAX
  )
    return `El tiempo de cada imagen va de ${SLIDE_MIN} a ${SLIDE_MAX} segundos.`;
  const check = (
    ids: string[] | null,
    known: ReadonlySet<string>,
    one: string,
    gone: string,
  ) => {
    if (!ids) return null;
    if (new Set(ids).size !== ids.length) return `${one} aparece dos veces.`;
    if (ids.some((id) => !known.has(id)))
      return `${gone} ya no está en la galería. Recarga la página.`;
    return null;
  };
  return (
    check(
      media.videoIds,
      gallery.videos,
      'Un video',
      'Uno de los videos elegidos',
    ) ??
    check(
      media.imageIds,
      gallery.images,
      'Una imagen',
      'Una de las imágenes elegidas',
    )
  );
}

/**
 * Lo que recibe el televisor: las piezas elegidas que siguen en la galería,
 * en el orden elegido (null = todas, en el orden de la galería). Regla 7.
 */
export function pickMedia<T extends { id: string }>(
  ids: string[] | null,
  gallery: readonly T[],
): T[] {
  if (!ids) return [...gallery];
  const byId = new Map(gallery.map((g) => [g.id, g]));
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
}
