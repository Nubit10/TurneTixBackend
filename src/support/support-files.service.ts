import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdir,
  open,
  readdir,
  stat,
  statfs,
  unlink,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  cleanFileName,
  HEAD_BYTES,
  type SupportFileType,
  supportFileTypeOf,
} from './helpers/support-files';

/** El archivo que dejó multer en la carpeta temporal. */
export interface IncomingSupportFile {
  path: string;
  size: number;
  name: string;
}

export interface StoredSupportFile extends SupportFileType {
  storedAs: string;
  name: string;
  bytes: number;
}

const NOT_ALLOWED =
  'Ese archivo no se puede enviar. Envía fotos (PNG, JPG o WEBP), videos (MP4, MOV o WEBM), PDF, Word, Excel, PowerPoint o texto.';
/** Un archivo recién copiado puede estar esperando a que se guarde su mensaje. */
const ORPHAN_AGE_MS = 60 * 60 * 1000;
const MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024;
/** Los nombres que pone `keep`: si la carpeta es compartida, lo demás no se toca. */
const OWN_NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Los archivos del soporte, en el disco de este servidor (SPEC-55, regla 4): una
 * captura puede traer nombres de pacientes, y no salen a otra empresa.
 */
@Injectable()
export class SupportFilesService {
  private readonly logger = new Logger(SupportFilesService.name);
  readonly directory: string;

  constructor(config: ConfigService) {
    this.directory = resolve(
      config.get<string>('SUPPORT_FILES_DIR') || 'archivos-de-soporte',
    );
  }

  /** Revisa el tipo por los bytes y lo guarda con un nombre que nadie adivina. */
  async keep(file: IncomingSupportFile): Promise<StoredSupportFile> {
    const name = cleanFileName(file.name);
    const type = supportFileTypeOf(await headOf(file.path), name);
    if (!type || file.size === 0) throw new BadRequestException(NOT_ALLOWED);
    await mkdir(this.directory, { recursive: true });
    await this.ensureRoom(file.size);
    const storedAs = randomUUID();
    await copyFile(file.path, join(this.directory, storedAs));
    return { ...type, storedAs, name, bytes: file.size };
  }

  /** Un disco lleno tumba también la base: se deja un colchón (SPEC-57). */
  private async ensureRoom(bytes: number) {
    const disk = await statfs(this.directory).catch(() => null);
    if (!disk || disk.bavail * disk.bsize - bytes > MIN_FREE_BYTES) return;
    this.logger.error('Queda poco disco: no se reciben archivos de soporte.');
    throw new ServiceUnavailableException(
      'En este momento no se pueden recibir archivos. Envía el mensaje sin el archivo.',
    );
  }

  /** No lanza: lo que no se pudo borrar lo recoge el barrido. */
  async remove(names: readonly string[]): Promise<void> {
    for (const name of names)
      await unlink(join(this.directory, name)).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT')
            this.logger.error(
              `No se pudo borrar un archivo de soporte: ${error.message}`,
            );
        },
      );
  }

  /** Los del disco con más de una hora; `inUse` dice cuáles siguen en un ticket. */
  async removeOrphans(
    inUse: (names: string[]) => Promise<ReadonlySet<string>>,
    now = Date.now(),
  ): Promise<number> {
    const names = await readdir(this.directory).catch(() => [] as string[]);
    const old: string[] = [];
    for (const name of names.filter((n) => OWN_NAME.test(n))) {
      const info = await stat(join(this.directory, name)).catch(() => null);
      if (info?.isFile() && now - info.mtimeMs > ORPHAN_AGE_MS) old.push(name);
    }
    if (old.length === 0) return 0;
    const used = await inUse(old);
    const orphans = old.filter((name) => !used.has(name));
    await this.remove(orphans);
    return orphans.length;
  }
}

async function headOf(path: string): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    return new Uint8Array(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
