import { PhotoCache } from './photo-cache';

describe('caché de la foto', () => {
  let now = 0;
  const cache = () => new PhotoCache<number>(1500, () => now);

  beforeEach(() => (now = 0));

  it('dos pedidos seguidos bajan una vez; vencida, vuelve a bajar', async () => {
    const c = cache();
    const load = jest.fn().mockResolvedValue(1);
    await c.get('a', load);
    await c.get('a', load);
    expect(load).toHaveBeenCalledTimes(1);
    now = 1600;
    await c.get('a', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('pedidos a la vez comparten la consulta en vuelo', async () => {
    const c = cache();
    const load = jest.fn().mockResolvedValue(7);
    const [x, y] = await Promise.all([c.get('a', load), c.get('a', load)]);
    expect([x, y]).toEqual([7, 7]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('invalidar la tira en el acto, y no guarda lo que estaba en vuelo', async () => {
    const c = cache();
    let release!: (v: number) => void;
    const slow = c.get('a', () => new Promise<number>((r) => (release = r)));
    c.invalidate('a');
    release(1);
    expect(await slow).toBe(1);
    const fresh = jest.fn().mockResolvedValue(2);
    expect(await c.get('a', fresh)).toBe(2);
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('una consulta fallida no se guarda; cada negocio va aparte', async () => {
    const c = cache();
    await expect(
      c.get('a', () => Promise.reject(new Error('base caída'))),
    ).rejects.toThrow();
    const load = jest.fn().mockResolvedValue(3);
    expect(await c.get('a', load)).toBe(3);
    expect(await c.get('b', load)).toBe(3);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
