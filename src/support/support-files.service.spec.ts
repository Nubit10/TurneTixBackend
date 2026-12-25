import { ConfigService } from '@nestjs/config';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SupportFilesService } from './support-files.service';

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(50, 1)]);
const TWO_HOURS_AGO = new Date(Date.now() - 2 * 60 * 60 * 1000);

describe('SupportFilesService (SPEC-55)', () => {
  let directory: string;
  let incoming: string;
  let service: SupportFilesService;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'soporte-'));
    incoming = await mkdtemp(join(tmpdir(), 'soporte-temporal-'));
    service = new SupportFilesService({
      get: () => directory,
    } as unknown as ConfigService);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
    await rm(incoming, { recursive: true, force: true });
  });

  const keep = async (name: string, content = PDF) => {
    const path = join(incoming, 'archivo');
    await writeFile(path, content);
    return service.keep({ path, name, size: content.length });
  };

  it('guarda con un nombre que no dice nada y borra', async () => {
    const stored = await keep('Informe.pdf');
    expect(stored).toMatchObject({ name: 'Informe.pdf', kind: 'document' });
    expect(await readdir(directory)).toEqual([stored.storedAs]);
    expect(stored.storedAs).not.toContain('Informe');
    await service.remove([stored.storedAs, 'uno-que-no-existe']);
    expect(await readdir(directory)).toEqual([]);
  });

  it('lo que no se acepta no toca el disco', async () => {
    await expect(keep('virus.exe', Buffer.from('MZ\0'))).rejects.toThrow(
      'no se puede enviar',
    );
    expect(await readdir(directory)).toEqual([]);
  });

  it('el barrido solo borra lo viejo, sin ticket y puesto por el soporte', async () => {
    const used = (await keep('a.pdf')).storedAs;
    const orphan = (await keep('b.pdf')).storedAs;
    const recent = (await keep('c.pdf')).storedAs;
    const foreign = 'de-otro-programa.txt';
    await writeFile(join(directory, foreign), 'no es del soporte');
    for (const name of [used, orphan, foreign])
      await utimes(join(directory, name), TWO_HOURS_AGO, TWO_HOURS_AGO);
    const asked: string[] = [];
    const removed = await service.removeOrphans((names) => {
      asked.push(...names);
      return Promise.resolve(new Set([used]));
    });
    expect(asked.sort()).toEqual([used, orphan].sort());
    expect(removed).toBe(1);
    expect((await readdir(directory)).sort()).toEqual(
      [used, recent, foreign].sort(),
    );
  });
});
