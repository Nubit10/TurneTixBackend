import { draftProblem } from './client-draft';

const SITES = [{ name: 'Principal' }, { name: 'Norte' }, { name: 'Sur' }];
const OWNER = { username: 'carlos' };
const admin = (username: string, sites: number[]) => ({ username, sites });

describe('un cliente nuevo con varias sedes (SPEC-65)', () => {
  it('una persona para todas, o repartidas: dos y una', () => {
    expect(
      draftProblem(SITES, OWNER, [{ username: 'ana', allSites: true }]),
    ).toBeNull();
    expect(
      draftProblem(SITES, OWNER, [admin('ana', [0, 1]), admin('luis', [2])]),
    ).toBeNull();
  });

  it('ninguna sede queda sin administrador, y dice cuál', () => {
    expect(draftProblem(SITES, OWNER, [admin('ana', [0, 2])])).toMatchObject({
      field: 'sites.1.admin',
      code: 'site_without_admin',
    });
  });

  it('nombres de sede y usuarios repetidos, aunque cambien las mayúsculas', () => {
    const twice = [{ name: 'Sede Norte' }, { name: 'sede  norte' }];
    expect(
      draftProblem(twice, OWNER, [{ username: 'ana', allSites: true }])?.field,
    ).toBe('sites.1.name');
    expect(
      draftProblem(SITES, OWNER, [admin('ana', [0, 1]), admin('Ana ', [2])])
        ?.field,
    ).toBe('admins.1.username');
  });

  it('el dueño no cuenta como administrador ni presta su usuario', () => {
    expect(draftProblem(SITES, OWNER, [])).toMatchObject({
      field: 'sites.0.admin',
      code: 'site_without_admin',
    });
    expect(
      draftProblem(SITES, OWNER, [admin(' Carlos', [0, 1, 2])])?.field,
    ).toBe('admins.0.username');
  });

  it('todas o cuáles, nunca las dos ni ninguna, y solo las de la lista', () => {
    const problem = (extra: object) =>
      draftProblem(SITES, OWNER, [{ username: 'ana', ...extra }])?.field;
    expect(problem({})).toBe('admins.0.sites');
    expect(problem({ allSites: true, sites: [0] })).toBe('admins.0.sites');
    expect(problem({ sites: [0, 1, 2, 3] })).toBe('admins.0.sites');
  });
});
