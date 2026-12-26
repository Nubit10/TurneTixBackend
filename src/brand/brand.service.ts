import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { CloudinaryService } from '../media/cloudinary.service';
import { imageFormatOf, mediaFolder } from '../media/helpers/media';
import { RealtimeService } from '../realtime/realtime.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { BusinessLogo } from './entities/business-logo.entity';
import { BrandLogo, logoName, toBrandLogo } from './helpers/brand-logo';

export interface BrandStatus {
  /** El nombre del negocio (SPEC-45): lo pinta el televisor. */
  name: string;
  /** Hay claves de Cloudinary: se puede subir. */
  configured: boolean;
  logo: BrandLogo | null;
}

const NO_FILE = 'Elige la imagen del logo.';
const NOT_AN_IMAGE = 'Sube el logo en PNG, JPG o WEBP.';
const NO_LOGO = 'Ese negocio no tiene logo.';

/** El nombre y el logo de cada negocio (SPEC-24 y 45). La imagen, en Cloudinary. */
@Injectable()
export class BrandService {
  constructor(
    @InjectRepository(BusinessLogo)
    private readonly logoRepository: Repository<BusinessLogo>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    private readonly cloudinary: CloudinaryService,
    private readonly realtime: RealtimeService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async status(businessId: string): Promise<BrandStatus> {
    const name = await this.nameOf(businessId);
    const logo = await this.logoRepository.findOneBy({ businessId });
    return {
      name,
      configured: this.cloudinary.configured(),
      logo: toBrandLogo(logo),
    };
  }

  statusOf(user: AuthenticatedUser): Promise<BrandStatus> {
    return this.status(requireBusiness(user));
  }

  /**
   * Sube el logo a "<Nombre>/logo/logo-<código>" y lo pone en todas las
   * pantallas. Si el anterior estaba en otra carpeta (el negocio cambió de
   * nombre, o es de cuando el logo iba en `imagenes`), se borra después (nunca
   * antes: si la subida falla, el viejo sigue).
   */
  async upload(
    user: AuthenticatedUser,
    file: Uint8Array | undefined,
    ip: string | null,
  ): Promise<BrandStatus> {
    const businessId = requireBusiness(user);
    if (!file || file.byteLength === 0) throw new BadRequestException(NO_FILE);
    if (!imageFormatOf(file)) throw new BadRequestException(NOT_AN_IMAGE);
    const business = await this.businessRepository.findOneByOrFail({
      id: businessId,
    });
    const previous = await this.logoRepository.findOneBy({ businessId });
    const uploaded = await this.cloudinary.uploadImage(
      file,
      mediaFolder(business.name, business.code, 'logo'),
      logoName(business.code),
    );
    const saved = await this.logoRepository.save(
      this.logoRepository.create({ businessId, ...uploaded }),
    );
    // `save` no relee `updatedAt` si la fila ya existía: se pide de nuevo.
    const logo = toBrandLogo(
      (await this.logoRepository.findOneBy({ businessId })) ?? saved,
    );
    if (previous && previous.publicId !== uploaded.publicId)
      await this.cloudinary.destroyImage(previous.publicId);
    await this.announce(user, ip, 'subido', business.name, logo);
    return { name: business.name, configured: true, logo };
  }

  /** Quita el logo: vuelve el de fábrica. Si Cloudinary falla, queda en el log. */
  async remove(
    user: AuthenticatedUser,
    ip: string | null,
  ): Promise<BrandStatus> {
    const businessId = requireBusiness(user);
    const name = await this.nameOf(businessId);
    const current = await this.logoRepository.findOneBy({ businessId });
    if (current) {
      await this.logoRepository.delete({ businessId });
      if (this.cloudinary.configured())
        await this.cloudinary.destroyImage(current.publicId);
      await this.announce(user, ip, 'quitado', name, null);
    }
    return { name, configured: this.cloudinary.configured(), logo: null };
  }

  /**
   * La URL del logo (ruta pública) por el `id` del negocio (SPEC-42) o, hasta
   * la fase 2, por su código. Mismo 404 siempre.
   */
  async publicUrl(idOrCode: string): Promise<string> {
    const wanted = idOrCode.trim().toLowerCase();
    const logo = await this.logoRepository
      .createQueryBuilder('logo')
      .innerJoin(Business, 'business', 'business.id = logo.businessId')
      .where(
        isUUID(wanted) ? 'business.id = :wanted' : 'business.code = :wanted',
        { wanted },
      )
      .andWhere('business.isActive = true')
      .getOne();
    if (!logo) throw new NotFoundException(NO_LOGO);
    return logo.url;
  }

  private async nameOf(businessId: string): Promise<string> {
    const { name } = await this.businessRepository.findOneOrFail({
      where: { id: businessId },
      select: { id: true, name: true },
    });
    return name;
  }

  private async announce(
    user: AuthenticatedUser,
    ip: string | null,
    change: 'subido' | 'quitado',
    name: string,
    logo: BrandLogo | null,
  ) {
    const businessId = requireBusiness(user);
    this.realtime.publish(businessId, { type: 'brand.changed', name, logo });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONFIGURACION_ACTUALIZADA,
      success: true,
      identifier: 'logo',
      detail: { logo: change },
    });
  }
}
