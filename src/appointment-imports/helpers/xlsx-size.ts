import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);

/**
 * Cuánto ocupa un XLSX ya abierto (SPEC-57). Es un ZIP: uno de 95 KB puede traer
 * dentro una hoja de cientos de MB que deja sin memoria al servidor.
 */
export const MAX_UNZIPPED_BYTES = 40 * 1024 * 1024;
const MAX_ENTRIES = 2_000;
const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;

export type XlsxSize = 'fits' | 'too_big' | 'damaged';

/**
 * Abre cada parte con un tope y la descarta. No se cree en el tamaño que declara
 * el archivo: es justo lo que mentiría quien lo arma. `inflateRaw` corre fuera
 * del hilo principal y para en seco al llegar al tope.
 */
export async function xlsxSize(
  data: Uint8Array,
  max = MAX_UNZIPPED_BYTES,
): Promise<XlsxSize> {
  const zip = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const end = endOfDirectory(zip);
  if (end < 0) return 'damaged';
  const count = zip.readUInt16LE(end + 10);
  if (count > MAX_ENTRIES) return 'too_big';
  let at = zip.readUInt32LE(end + 16);
  let left = max;
  try {
    for (let i = 0; i < count; i += 1) {
      if (zip.readUInt32LE(at) !== DIRECTORY_ENTRY) return 'damaged';
      const method = zip.readUInt16LE(at + 10);
      const packed = zip.readUInt32LE(at + 20);
      const local = zip.readUInt32LE(at + 42);
      const extras =
        zip.readUInt16LE(at + 28) +
        zip.readUInt16LE(at + 30) +
        zip.readUInt16LE(at + 32);
      at += 46 + extras;
      if (zip.readUInt32LE(local) !== LOCAL_ENTRY) return 'damaged';
      const start =
        local +
        30 +
        zip.readUInt16LE(local + 26) +
        zip.readUInt16LE(local + 28);
      const content = zip.subarray(start, start + packed);
      if (method === 0) left -= content.byteLength;
      else if (method === 8 && content.byteLength > 0)
        left -= (await inflate(content, { maxOutputLength: Math.max(1, left) }))
          .byteLength;
      if (left <= 0) return 'too_big';
    }
    return 'fits';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE'
      ? 'too_big'
      : 'damaged';
  }
}

/** Está al final, tras un comentario de 64 KB como mucho. */
function endOfDirectory(zip: Buffer): number {
  const lowest = Math.max(0, zip.length - 22 - 0xffff);
  for (let i = zip.length - 22; i >= lowest; i -= 1)
    if (zip.readUInt32LE(i) === END_OF_DIRECTORY) return i;
  return -1;
}
