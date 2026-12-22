import { BadRequestException, ConflictException } from '@nestjs/common';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import type { CloudinaryService } from './cloudinary.service';
import { MediaKind } from './interfaces/media-kind';
import { MediaService } from './media.service';

const user = {
  id: 'u1',
  businessId: 'b1',
  fullName: 'Admin',
} as AuthenticatedUser;
const dir = mkdtempSync(join(tmpdir(), 'media-spec-'));
const mp4 = join(dir, 'v.mp4');
writeFileSync(mp4, Buffer.from('\0\0\0\x20ftypisom0000000000', 'latin1'));

function setup(duration: number, count = 0) {
  const destroy = jest.fn(() => Promise.resolve(true));
  const save = jest.fn((m: object) =>
    Promise.resolve({ ...m, id: 'm1', createdAt: new Date() }),
  );
  const cloudinary = {
    cloudName: () => 'nube',
    configured: () => true,
    upload: () =>
      Promise.resolve({
        publicId: 'N/videos/vid-1',
        url: 'u',
        format: 'mp4',
        width: 640,
        height: 360,
        bytes: 20,
        version: 3,
        duration,
      }),
    destroy,
  } as unknown as CloudinaryService;
  const repo = {
    countBy: () => Promise.resolve(count),
    create: (m: object) => m,
    save,
    manager: {
      findOneByOrFail: () => Promise.resolve({ name: 'N', code: 'n' }),
      find: () => Promise.resolve([]),
    },
  };
  const records = { record: () => Promise.resolve() };
  const service = new MediaService(
    repo as never,
    cloudinary,
    {} as never,
    records as never,
  );
  return { service, destroy, save };
}

describe('galería: subir video (SPEC-26)', () => {
  it('más de 3 minutos: se borra de Cloudinary y 400', async () => {
    const { service, destroy, save } = setup(181);
    await expect(
      service.upload(user, { path: mp4, size: 20, name: 'v.mp4' }, null),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(destroy).toHaveBeenCalledWith('N/videos/vid-1', 'video');
    expect(save).not.toHaveBeenCalled();
  });
  it('hasta 3 minutos: se guarda con la URL de entrega y el póster', async () => {
    const { service, destroy } = setup(180);
    const media = await service.upload(
      user,
      { path: mp4, size: 20, name: 'v.mp4' },
      null,
    );
    expect(destroy).not.toHaveBeenCalled();
    expect(media.kind).toBe(MediaKind.VIDEO);
    expect(media.url).toBe(
      'https://res.cloudinary.com/nube/video/upload/q_auto,w_1920,c_limit/v3/N/videos/vid-1.mp4',
    );
    expect(media.posterUrl).toContain('/so_0,');
  });
  it('con 5 videos: 409 sin subir', async () => {
    const { service } = setup(10, 5);
    await expect(
      service.upload(user, { path: mp4, size: 20, name: 'v.mp4' }, null),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
