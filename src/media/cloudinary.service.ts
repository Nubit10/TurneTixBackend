import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { signParams } from './helpers/media';

interface Credentials {
  cloud: string;
  key: string;
  secret: string;
}

export type ResourceType = 'image' | 'video';

/** Lo que guardamos de un recurso subido. */
export interface UploadedMedia {
  publicId: string;
  url: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  version: number;
  /** Segundos; solo video. */
  duration: number | null;
}

interface CloudinaryReply {
  public_id?: string;
  secure_url?: string;
  format?: string;
  width?: number;
  height?: number;
  bytes?: number;
  version?: number;
  duration?: number;
  result?: string;
  error?: { message?: string };
}

export const MEDIA_NOT_CONFIGURED =
  'La subida de imágenes no está configurada en el servidor.';
export const UPLOAD_FAILED = 'No se pudo subir el archivo. Intenta de nuevo.';
const LOGO_FAILED = 'No se pudo subir el logo. Intenta de nuevo.';
const UNREADABLE = {
  image: 'Ese archivo no es una imagen válida.',
  video: 'Ese archivo no es un video válido.',
} as const;

/** Un video de 50 MB tarda más en subir que una imagen. */
const TIMEOUT_MS = { image: 20_000, video: 120_000 } as const;

/**
 * Cloudinary por su API REST (sin SDK): firmar, subir, borrar (SPEC-24 y 26).
 * Las claves nunca salen del servidor. Monolito: `lib/fondos/cloudinary.ts`.
 */
@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);
  private readonly credentials: Credentials | null;

  constructor(config: ConfigService) {
    const cloud = config.get<string>('CLOUDINARY_CLOUD_NAME')?.trim();
    const key = config.get<string>('CLOUDINARY_API_KEY')?.trim();
    const secret = config.get<string>('CLOUDINARY_API_SECRET')?.trim();
    this.credentials =
      cloud && key && secret
        ? { cloud: cloud.toLowerCase(), key, secret }
        : null;
  }

  configured(): boolean {
    return this.credentials !== null;
  }

  /** El nombre de la cuenta (para armar URLs de entrega). */
  cloudName(): string {
    return this.requireCredentials().cloud;
  }

  /** El logo: un recurso fijo que se reemplaza (`invalidate` olvida el anterior). */
  uploadImage(
    bytes: Uint8Array,
    folder: string,
    name: string,
  ): Promise<UploadedMedia> {
    return this.upload(
      'image',
      new Blob([Buffer.from(bytes)]),
      { folder, public_id: name, overwrite: 'true', invalidate: 'true' },
      LOGO_FAILED,
    );
  }

  /**
   * Sube un archivo de la galería. 400 si Cloudinary no lo puede leer; 503
   * si no responde.
   */
  upload(
    type: ResourceType,
    file: Blob,
    params: Record<string, string>,
    failMessage = UPLOAD_FAILED,
  ): Promise<UploadedMedia> {
    return this.call(type, 'upload', params, file, failMessage).then(
      (reply) => {
        if (!reply.public_id || !reply.secure_url)
          throw new ServiceUnavailableException(failMessage);
        return {
          publicId: reply.public_id,
          url: reply.secure_url,
          format: reply.format ?? '',
          width: reply.width ?? 0,
          height: reply.height ?? 0,
          bytes: reply.bytes ?? file.size,
          version: reply.version ?? 0,
          duration: typeof reply.duration === 'number' ? reply.duration : null,
        };
      },
    );
  }

  /** Borra un recurso. Nunca lanza: un recurso huérfano solo va al log. */
  async destroy(
    publicId: string,
    type: ResourceType = 'image',
  ): Promise<boolean> {
    try {
      const reply = await this.call(type, 'destroy', {
        public_id: publicId,
        invalidate: 'true',
      });
      return reply.result === 'ok' || reply.result === 'not found';
    } catch (error) {
      this.logger.warn(
        `No se pudo borrar ${publicId} de Cloudinary: ${(error as Error).message}`,
      );
      return false;
    }
  }

  /** El logo (SPEC-24). */
  destroyImage(publicId: string): Promise<boolean> {
    return this.destroy(publicId, 'image');
  }

  private requireCredentials(): Credentials {
    if (!this.credentials)
      throw new ServiceUnavailableException(MEDIA_NOT_CONFIGURED);
    return this.credentials;
  }

  private async call(
    type: ResourceType,
    action: 'upload' | 'destroy',
    params: Record<string, string>,
    file?: Blob,
    failMessage = UPLOAD_FAILED,
  ): Promise<CloudinaryReply> {
    const credentials = this.requireCredentials();
    const signed = {
      ...params,
      timestamp: String(Math.floor(Date.now() / 1000)),
    };
    const form = new FormData();
    for (const [key, value] of Object.entries(signed)) form.append(key, value);
    form.append('api_key', credentials.key);
    form.append('signature', signParams(signed, credentials.secret));
    if (file) form.append('file', file, 'archivo');

    let response: Response;
    try {
      response = await fetch(
        `https://api.cloudinary.com/v1_1/${credentials.cloud}/${type}/${action}`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(TIMEOUT_MS[type]),
        },
      );
    } catch (error) {
      this.logger.error(
        `Cloudinary no respondió (${type}/${action}): ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(failMessage);
    }
    const reply = (await response.json().catch(() => ({}))) as CloudinaryReply;
    if (response.ok) return reply;
    const message = reply.error?.message ?? `HTTP ${response.status}`;
    // 400 de Cloudinary al subir: el archivo no se puede leer.
    if (response.status === 400 && file)
      throw new BadRequestException(UNREADABLE[type]);
    this.logger.error(`Cloudinary rechazó ${type}/${action}: ${message}`);
    throw new ServiceUnavailableException(failMessage);
  }
}
