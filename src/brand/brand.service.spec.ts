import type { Repository } from 'typeorm';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import type { Business } from '../businesses/entities/business.entity';
import type { CloudinaryService } from '../media/cloudinary.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SecurityEventsService } from '../security/security-events.service';
import { BrandService } from './brand.service';
import type { BusinessLogo } from './entities/business-logo.entity';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const user = {
  id: 'u1',
  businessId: 'b1',
  username: 'admin',
} as unknown as AuthenticatedUser;

function setup(previous: string | null) {
  const steps: string[] = [];
  let row = previous ? { businessId: 'b1', publicId: previous } : null;
  const logos = {
    findOneBy: () =>
      Promise.resolve(row && { ...row, updatedAt: new Date('2026-12-25') }),
    create: (value: object) => value,
    save: (value: { businessId: string; publicId: string }) => {
      row = value;
      return Promise.resolve(value);
    },
  };
  const cloudinary = {
    uploadImage: (_: Uint8Array, folder: string, name: string) => {
      steps.push(`sube ${folder}/${name}`);
      return Promise.resolve({ publicId: `${folder}/${name}`, url: 'u' });
    },
    destroyImage: (publicId: string) => {
      steps.push(`borra ${publicId}`);
      return Promise.resolve(true);
    },
  };
  const service = new BrandService(
    logos as unknown as Repository<BusinessLogo>,
    {
      findOneByOrFail: () =>
        Promise.resolve({ name: 'Hospital Chinú', code: 'chinu' }),
    } as unknown as Repository<Business>,
    cloudinary as unknown as CloudinaryService,
    { publish: () => undefined } as unknown as RealtimeService,
    {
      record: () => Promise.resolve(),
    } as unknown as SecurityEventsService,
  );
  return { service, steps };
}

describe('la carpeta del logo (SPEC-24, v3)', () => {
  it('va a "<Nombre del negocio>/logo"', async () => {
    const { service, steps } = setup(null);
    await service.upload(user, PNG, null);
    expect(steps).toEqual(['sube Hospital Chinú/logo/logo-chinu']);
  });

  it('el que estaba en "imagenes" se borra, después de subir el nuevo', async () => {
    const { service, steps } = setup('Hospital Chinú/imagenes/logo-chinu');
    await service.upload(user, PNG, null);
    expect(steps).toEqual([
      'sube Hospital Chinú/logo/logo-chinu',
      'borra Hospital Chinú/imagenes/logo-chinu',
    ]);
  });

  it('cambiarlo en la misma carpeta no borra el recién subido', async () => {
    const { service, steps } = setup('Hospital Chinú/logo/logo-chinu');
    await service.upload(user, PNG, null);
    expect(steps).toEqual(['sube Hospital Chinú/logo/logo-chinu']);
  });
});
