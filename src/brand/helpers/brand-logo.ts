import { MIN_LOGO_SIDE } from '../../media/helpers/media';
import type { BrandLogo } from '../../realtime/interfaces/realtime-event';
import type { BusinessLogo } from '../entities/business-logo.entity';

export type { BrandLogo };

/** El logo tal como sale por la API y por el canal. */
export function toBrandLogo(logo: BusinessLogo | null): BrandLogo | null {
  if (!logo) return null;
  return {
    url: logo.url,
    width: logo.width,
    height: logo.height,
    bytes: logo.bytes,
    format: logo.format,
    updatedAt: logo.updatedAt.toISOString(),
    lowResolution: Math.min(logo.width, logo.height) < MIN_LOGO_SIDE,
  };
}

/** El recurso del logo: único por negocio aunque dos compartan nombre. */
export const logoName = (businessCode: string) => `logo-${businessCode}`;
