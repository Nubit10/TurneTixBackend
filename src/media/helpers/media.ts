/**
 * Ayudas puras de los archivos del negocio en Cloudinary (SPEC-24).
 * Monolito: `lib/fondos/cloudinary.ts` (firma) y `EditorLogo.tsx` (tipos).
 */
import { createHash } from 'node:crypto';

/** Las subcarpetas de cada negocio (decisión del dueño, 2026-12-09; `logo`, 2026-12-25). */
export const MEDIA_FOLDERS = {
  images: 'imagenes',
  videos: 'videos',
  logo: 'logo',
} as const;
export type MediaKind = keyof typeof MEDIA_FOLDERS;

/** Lo que Cloudinary no admite en una carpeta, o que la partiría en dos. */
const FORBIDDEN = /[/\\?&#%<>:"'*|]+/g;

/**
 * La carpeta del negocio: su nombre, sin lo prohibido ni espacios de sobra.
 * Si no queda nada, el código (siempre válido, es un slug).
 */
export function businessFolder(name: string, code: string): string {
  const clean = name.replace(FORBIDDEN, ' ').replace(/\s+/g, ' ').trim();
  return clean.slice(0, 100).trim() || code;
}

export function mediaFolder(name: string, code: string, kind: MediaKind) {
  return `${businessFolder(name, code)}/${MEDIA_FOLDERS[kind]}`;
}

/**
 * La firma de Cloudinary: los parámetros en orden alfabético, "clave=valor"
 * unidos con "&", seguidos del secreto, en SHA-1.
 */
export function signParams(
  params: Record<string, string>,
  secret: string,
): string {
  const text = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1')
    .update(text + secret)
    .digest('hex');
}

export type ImageFormat = 'png' | 'jpg' | 'webp';

const startsWith = (bytes: Uint8Array, signature: number[], at = 0) =>
  bytes.length >= at + signature.length &&
  signature.every((value, i) => bytes[at + i] === value);

/**
 * El tipo de imagen por sus primeros bytes: el nombre y el `Content-Type`
 * los pone quien sube. Null si no es PNG, JPEG ni WEBP (SVG y GIF, no).
 */
export function imageFormatOf(bytes: Uint8Array): ImageFormat | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpg';
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return 'webp';
  return null;
}

/** Por debajo de esto el logo se ve borroso en el televisor (monolito). */
export const MIN_LOGO_SIDE = 300;

// --- Galería de imágenes y videos (SPEC-26) ---

export type VideoFormat = 'mp4' | 'mov' | 'webm';

/**
 * El tipo de video por sus primeros bytes: MP4 y MOV llevan "ftyp" en el
 * byte 4 (MOV con la marca "qt  "); WEBM empieza con la cabecera EBML.
 */
export function videoFormatOf(bytes: Uint8Array): VideoFormat | null {
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'webm';
  if (!startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) return null;
  const brand = String.fromCharCode(...bytes.subarray(8, 12));
  return brand === 'qt  ' ? 'mov' : 'mp4';
}

/** Topes de la galería (D2 y D3, 2026-12-09). */
export const MEDIA_LIMITS = {
  imageBytes: 8 * 1024 * 1024,
  videoBytes: 50 * 1024 * 1024,
  videoSeconds: 180,
  images: 20,
  videos: 5,
} as const;

/**
 * Cómo se entrega un video al televisor: MP4, calidad automática y a lo sumo
 * 1920 de ancho (no el original). El póster: su primer cuadro en JPG.
 */
export function videoUrls(
  cloud: string,
  publicId: string,
  version: number,
): { url: string; posterUrl: string } {
  const base = `https://res.cloudinary.com/${cloud}/video/upload`;
  const path = publicId.split('/').map(encodeURIComponent).join('/');
  return {
    url: `${base}/q_auto,w_1920,c_limit/v${version}/${path}.mp4`,
    posterUrl: `${base}/so_0,q_auto,w_1920,c_limit/v${version}/${path}.jpg`,
  };
}

/**
 * Qué es el fondo de la cartelera: null (de fábrica o liso), 'video' si es un
 * video de Cloudinary, si no 'image'.
 */
export function backgroundKindOf(background: string): 'image' | 'video' | null {
  if (background === '' || background === 'none') return null;
  try {
    const url = new URL(background);
    if (
      url.hostname === 'res.cloudinary.com' &&
      url.pathname.split('/')[2] === 'video'
    )
      return 'video';
  } catch {
    return null;
  }
  return 'image';
}
