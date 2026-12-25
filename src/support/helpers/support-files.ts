/** Qué archivos se aceptan en el soporte (SPEC-55). El tipo sale de los bytes. */
import { extname } from 'node:path';
import { imageFormatOf, videoFormatOf } from '../../media/helpers/media';

export type SupportFileKind = 'image' | 'video' | 'document';

export interface SupportFileType {
  kind: SupportFileKind;
  mime: string;
}

export const SUPPORT_LIMITS = {
  fileBytes: 50 * 1024 * 1024,
  filesPerTicket: 30,
  openTicketsPerPerson: 5,
  textLength: 2000,
} as const;

/** Bytes que hacen falta para reconocer un archivo, también uno de texto. */
export const HEAD_BYTES = 4096;

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];

const OFFICE = 'application/vnd.openxmlformats-officedocument';
const MODERN_OFFICE: Record<string, string> = {
  '.docx': `${OFFICE}.wordprocessingml.document`,
  '.xlsx': `${OFFICE}.spreadsheetml.sheet`,
  '.pptx': `${OFFICE}.presentationml.presentation`,
};
const OLD_OFFICE: Record<string, string> = {
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
};
const TEXT = new Set(['.txt', '.csv', '.log', '.xml', '.json']);

/** La foto de un iPhone (HEIC) lleva la misma cabecera que un MP4. */
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'mif1', 'msf1', 'avif']);

const startsWith = (head: Uint8Array, signature: readonly number[]) =>
  signature.every((byte, i) => head[i] === byte);

const document = (mime: string | undefined): SupportFileType | null =>
  mime ? { kind: 'document', mime } : null;

/** null: no se acepta. */
export function supportFileTypeOf(
  head: Uint8Array,
  name: string,
): SupportFileType | null {
  const image = imageFormatOf(head);
  if (image)
    return {
      kind: 'image',
      mime: image === 'jpg' ? 'image/jpeg' : `image/${image}`,
    };
  const video = videoFormatOf(head);
  if (video) {
    const brand = String.fromCharCode(...head.subarray(8, 12));
    if (HEIC_BRANDS.has(brand)) return document('image/heic');
    return {
      kind: 'video',
      mime: video === 'mov' ? 'video/quicktime' : `video/${video}`,
    };
  }
  const extension = extname(name).toLowerCase();
  if (startsWith(head, PDF)) return document('application/pdf');
  if (startsWith(head, ZIP)) return document(MODERN_OFFICE[extension]);
  if (startsWith(head, OLE)) return document(OLD_OFFICE[extension]);
  if (TEXT.has(extension) && head.length > 0 && !head.includes(0))
    return document('text/plain; charset=utf-8');
  return null;
}

/** El nombre que se muestra: sin rutas ni caracteres de control. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f"]/g, '').trim();
  if (clean.length <= 120) return clean || 'archivo';
  const extension = extname(clean).slice(0, 10);
  return clean.slice(0, 120 - extension.length) + extension;
}

const FILE_LABEL: Record<SupportFileKind, string> = {
  image: 'Foto',
  video: 'Video',
  document: 'Archivo',
};

/** Lo que se lee en la bandeja: el texto o, sin él, qué se envió. */
/** Varios archivos llegan como mensajes seguidos: dentro de este rato son un mismo envío. */
const SAME_BATCH_MS = 2 * 60_000;

/**
 * Lo que muestra la lista tras un mensaje. Las fotos que acompañan un texto no lo
 * tapan: se sigue leyendo qué pidió la persona, y no «Archivo».
 */
export function nextPreview(
  text: string,
  kind: SupportFileKind | null,
  previous: { text: string; fromSameSide: boolean; at: Date | null },
  now: Date,
): string {
  const sameBatch =
    previous.fromSameSide &&
    previous.at !== null &&
    now.getTime() - previous.at.getTime() < SAME_BATCH_MS;
  if (!text.trim() && previous.text && sameBatch) return previous.text;
  return previewOf(text, kind);
}

export function previewOf(text: string, kind: SupportFileKind | null): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (!line) return kind ? FILE_LABEL[kind] : '';
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}
