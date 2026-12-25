/** Lo que comparten las rutas de los tres lados: recibir y entregar archivos. */
import { NotFoundException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import type { Response } from 'express';
import { diskStorage } from 'multer';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { IncomingSupportFile } from '../support-files.service';
import { SUPPORT_LIMITS, type SupportFileKind } from './support-files';

/** A disco, no a memoria: un video pesa hasta 50 MB. */
export const SUPPORT_UPLOAD: MulterOptions = {
  storage: diskStorage({ destination: tmpdir() }),
  limits: { fileSize: SUPPORT_LIMITS.fileBytes, files: 1 },
};

export const SUPPORT_MESSAGE_BODY = {
  schema: {
    type: 'object' as const,
    properties: {
      text: { type: 'string' as const },
      file: { type: 'string' as const, format: 'binary' },
    },
  },
};

/** Entrega el archivo recibido y al final borra la copia temporal, salga bien o mal. */
export async function withFile<T>(
  file: Express.Multer.File | undefined,
  send: (file?: IncomingSupportFile) => Promise<T>,
): Promise<T> {
  try {
    return await send(
      file && {
        path: file.path,
        size: file.size,
        // Multer entrega el nombre en latin1: así se leen las tildes.
        name: Buffer.from(file.originalname, 'latin1').toString('utf8'),
      },
    );
  } finally {
    if (file?.path) await unlink(file.path).catch(() => undefined);
  }
}

export interface SupportFileToSend {
  storedAs: string;
  name: string;
  type: string;
  kind: SupportFileKind;
}

/** Fotos, videos y PDF se ven en el navegador; lo demás se descarga. */
const opensInBrowser = (file: SupportFileToSend) =>
  file.kind !== 'document' || file.type === 'application/pdf';

/** `sendFile` responde por partes (`Range`): el video se puede adelantar. */
export function sendSupportFile(
  response: Response,
  directory: string,
  file: SupportFileToSend,
): Promise<void> {
  const disposition = opensInBrowser(file) ? 'inline' : 'attachment';
  response.setHeader('Content-Type', file.type);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', 'private, no-store');
  response.setHeader(
    'Content-Disposition',
    `${disposition}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
  );
  return new Promise((resolve, reject) => {
    response.sendFile(
      file.storedAs,
      { root: directory, cacheControl: false },
      (error?: Error) => {
        // Quien cierra la foto a medias corta la conexión: no es un error.
        if (!error || response.headersSent) return resolve();
        response.removeHeader('Content-Type');
        response.removeHeader('Content-Disposition');
        reject(new NotFoundException('Ese archivo ya no está disponible.'));
      },
    );
  });
}
