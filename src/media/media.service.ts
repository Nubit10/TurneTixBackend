import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { open } from 'node:fs/promises';
import { Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { RealtimeService } from '../realtime/realtime.service';
import { Screen } from '../screens/entities/screen.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { BusinessSettings } from '../settings/entities/business-settings.entity';
import { CloudinaryService } from './cloudinary.service';
import { BusinessMedia } from './entities/business-media.entity';
import {
  imageFormatOf,
  MEDIA_LIMITS,
  mediaFolder,
  videoFormatOf,
  videoUrls,
} from './helpers/media';
import { MediaKind } from './interfaces/media-kind';

/** El archivo que dejó multer en disco. */
export interface IncomingFile {
  path: string;
  size: number;
  name: string;
}

export interface PublicMedia {
  id: string;
  kind: MediaKind;
  url: string;
  posterUrl: string | null;
  format: string;
  width: number;
  height: number;
  bytes: number;
  duration: number | null;
  name: string;
  createdAt: string;
  inUse: boolean;
}

const NO_FILE = 'Elige la imagen o el video.';
const NOT_ALLOWED = 'Sube imágenes PNG, JPG o WEBP, o videos MP4, WEBM o MOV.';
const MB = 1024 * 1024;

/** La galería de imágenes y videos de cada negocio (SPEC-26). */
@Injectable()
export class MediaService {
  constructor(
    @InjectRepository(BusinessMedia)
    private readonly mediaRepository: Repository<BusinessMedia>,
    private readonly cloudinary: CloudinaryService,
    private readonly realtime: RealtimeService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async list(user: AuthenticatedUser, kind?: MediaKind) {
    const businessId = requireBusiness(user);
    const [items, background] = await Promise.all([
      this.mediaRepository.find({
        where: { businessId, ...(kind ? { kind } : {}) },
        order: { createdAt: 'DESC' },
      }),
      this.backgroundOf(businessId),
    ]);
    return {
      configured: this.cloudinary.configured(),
      limits: MEDIA_LIMITS,
      items: items.map((m) => toPublicMedia(m, background)),
    };
  }

  /**
   * Sube una imagen a "<Nombre>/imagenes" o un video a "<Nombre>/videos".
   * El tipo sale de los bytes; el video que dura de más se borra en el acto.
   */
  async upload(
    user: AuthenticatedUser,
    file: IncomingFile | undefined,
    ip: string | null,
  ): Promise<PublicMedia> {
    const businessId = requireBusiness(user);
    if (!file || file.size === 0) throw new BadRequestException(NO_FILE);
    const head = await firstBytes(file.path);
    const kind = imageFormatOf(head)
      ? MediaKind.IMAGE
      : videoFormatOf(head)
        ? MediaKind.VIDEO
        : null;
    if (!kind) throw new BadRequestException(NOT_ALLOWED);
    if (kind === MediaKind.IMAGE && file.size > MEDIA_LIMITS.imageBytes)
      throw new PayloadTooLargeException(
        `La imagen pesa más de ${MEDIA_LIMITS.imageBytes / MB} MB.`,
      );
    await this.assertRoom(businessId, kind);
    this.cloudinary.cloudName(); // 503 antes de gastar nada si no hay claves

    const business = await this.mediaRepository.manager.findOneByOrFail(
      Business,
      { id: businessId },
    );
    const uploaded = await this.cloudinary.upload(
      kind,
      await openAsBlob(file.path),
      {
        folder: mediaFolder(
          business.name,
          business.code,
          kind === MediaKind.IMAGE ? 'images' : 'videos',
        ),
        public_id: `${kind === MediaKind.IMAGE ? 'img' : 'vid'}-${randomUUID().slice(0, 13)}`,
      },
    );
    if (
      kind === MediaKind.VIDEO &&
      (uploaded.duration ?? 0) > MEDIA_LIMITS.videoSeconds
    ) {
      await this.cloudinary.destroy(uploaded.publicId, 'video');
      throw new BadRequestException(
        `El video dura más de ${MEDIA_LIMITS.videoSeconds / 60} minutos.`,
      );
    }
    const delivery =
      kind === MediaKind.VIDEO
        ? videoUrls(
            this.cloudinary.cloudName(),
            uploaded.publicId,
            uploaded.version,
          )
        : { url: uploaded.url, posterUrl: null };
    const saved = await this.mediaRepository.save(
      this.mediaRepository.create({
        businessId,
        kind,
        publicId: uploaded.publicId,
        url: delivery.url,
        posterUrl: delivery.posterUrl,
        format: uploaded.format.slice(0, 10),
        width: uploaded.width,
        height: uploaded.height,
        bytes: uploaded.bytes,
        duration: uploaded.duration,
        name: file.name.slice(0, 120) || 'archivo',
        createdBy: user.id,
      }),
    );
    await this.notifyScreens(businessId);
    await this.record(user, ip, { galeria: 'subido', tipo: kind });
    return toPublicMedia(saved, '');
  }

  /**
   * Borra uno. Si era el fondo de la cartelera, vuelve el de fábrica y las
   * pantallas se enteran (`settings.changed`).
   */
  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const businessId = requireBusiness(user);
    const media = await this.mediaRepository.findOneBy({ id, businessId });
    if (!media)
      throw new NotFoundException('Ese archivo no está en la galería.');
    await this.mediaRepository.delete({ id });
    const reset = await this.mediaRepository.manager
      .createQueryBuilder()
      .update(BusinessSettings)
      .set({ background: '', version: () => '"version" + 1' })
      .where('"businessId" = :businessId AND "background" = :url', {
        businessId,
        url: media.url,
      })
      .execute();
    if (reset.affected)
      this.realtime.publish(businessId, { type: 'settings.changed' });
    await this.notifyScreens(businessId);
    await this.cloudinary.destroy(media.publicId, media.kind);
    await this.record(user, ip, {
      galeria: 'borrado',
      tipo: media.kind,
      ...(reset.affected ? { fondo: 'de fábrica' } : {}),
    });
  }

  /**
   * SPEC-31, regla 7: los televisores que muestran "todos" o esa pieza
   * cambian; cada uno vuelve a pedir su foto.
   */
  private async notifyScreens(businessId: string) {
    const screens = await this.mediaRepository.manager.find(Screen, {
      where: { businessId },
      select: { id: true },
    });
    if (screens.length)
      this.realtime.publish(businessId, {
        type: 'screen.changed',
        screenIds: screens.map((s) => s.id),
      });
  }

  /** 409 si la galería de ese tipo está llena (D3). */
  private async assertRoom(businessId: string, kind: MediaKind) {
    const count = await this.mediaRepository.countBy({ businessId, kind });
    const max =
      kind === MediaKind.IMAGE ? MEDIA_LIMITS.images : MEDIA_LIMITS.videos;
    if (count >= max)
      throw new ConflictException(
        `La galería está llena (${max} ${kind === MediaKind.IMAGE ? 'imágenes' : 'videos'}): borra algo antes de subir más.`,
      );
  }

  private async backgroundOf(businessId: string): Promise<string> {
    const settings = await this.mediaRepository.manager.findOne(
      BusinessSettings,
      { where: { businessId }, select: { businessId: true, background: true } },
    );
    return settings?.background ?? '';
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    detail: Record<string, unknown>,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONFIGURACION_ACTUALIZADA,
      success: true,
      identifier: 'galeria',
      detail,
    });
  }
}

function toPublicMedia(media: BusinessMedia, background: string): PublicMedia {
  return {
    id: media.id,
    kind: media.kind,
    url: media.url,
    posterUrl: media.posterUrl,
    format: media.format,
    width: media.width,
    height: media.height,
    bytes: media.bytes,
    duration: media.duration,
    name: media.name,
    createdAt: media.createdAt.toISOString(),
    inUse: background !== '' && background === media.url,
  };
}

async function firstBytes(path: string): Promise<Uint8Array> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buffer, 0, 16, 0);
    return new Uint8Array(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
