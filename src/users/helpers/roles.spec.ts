import {
  ADMISSION_REGISTER_SECTION,
  ADMISSIONS_SECTION,
  canAccessSection,
  SECTION_ADMISSIONS_FREE_ORDER,
  sectionsOfRole,
} from '../../auth/interfaces/sections';
import { UserRole } from '../../auth/interfaces/user-role';
import {
  checkCreate,
  checkKeepsAnAdmin,
  checkUpdate,
  PORTER_ONLY_REGISTERS,
  checkReach,
} from './permission-policy';

const admin = { id: 'a1', role: UserRole.ADMIN, sections: null };

describe('la contraseña propia desde Usuarios (SPEC-54)', () => {
  const self = { ...admin, isActive: true };
  const change = (currentPassword?: 'missing' | 'wrong' | 'ok') =>
    checkUpdate(admin, self, { password: 'nueva', currentPassword });

  it('pide la actual: una sesión abierta no basta', () => {
    expect(change()).toMatchObject({ status: 400 });
    expect(change('missing')?.reason).toMatch(/escribe también la actual/);
    expect(change('wrong')?.reason).toMatch(/no es correcta/);
    expect(change('ok')).toBeNull();
  });

  it('la de otra persona, el administrador la pone sin saberla', () => {
    const other = { ...self, id: 'u2', role: UserRole.ADMISSIONS };
    expect(checkUpdate(admin, other, { password: 'nueva' })).toBeNull();
  });
});

describe('la cuenta de quien lleva más sedes (SPEC-65)', () => {
  const reach = (
    id: string,
    siteIds: string[],
    organizationId: string | null = null,
  ) => ({ id, siteIds, organizationId });
  const all = reach('todas', ['norte', 'sur'], 'org');
  const two = reach('dos', ['norte', 'sur']);
  const north = reach('norte', ['norte']);

  it('el de una sede no cambia al que lleva esa y otra', () => {
    expect(checkReach(north, two)?.status).toBe(403);
    expect(checkReach(north, all)?.status).toBe(403);
    expect(checkReach(reach('b', ['norte'], 'otra'), all)?.status).toBe(403);
  });

  it('las mismas sedes no bastan contra quien tendrá también las futuras', () => {
    expect(checkReach(two, all)?.status).toBe(403);
    expect(checkReach(all, two)).toBeNull();
  });

  it('sí la cambia él mismo o quien llega igual de lejos', () => {
    expect(checkReach(all, all)).toBeNull();
    expect(checkReach(two, { ...two, id: 'otra' })).toBeNull();
    expect(checkReach(all, { ...all, id: 'socio' })).toBeNull();
    expect(checkReach(two, north)).toBeNull();
    expect(checkReach(north, reach('b', ['norte']))).toBeNull();
  });
});

describe('roles de SPEC-36', () => {
  it('la admisionista trae registrar, llamar y lo que tenía el operador', () => {
    const keys = sectionsOfRole(UserRole.ADMISSIONS).map((s) => s.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        ADMISSION_REGISTER_SECTION,
        ADMISSIONS_SECTION,
        'agenda',
        'arrivals',
        'walk-in',
        'counter',
        'open-screen',
      ]),
    );
    expect(keys).not.toContain(SECTION_ADMISSIONS_FREE_ORDER);
  });

  it('el portero solo registra, diga lo que diga su lista', () => {
    expect(sectionsOfRole(UserRole.PORTER).map((s) => s.key)).toEqual([
      ADMISSION_REGISTER_SECTION,
    ]);
    expect(
      canAccessSection(UserRole.PORTER, null, ADMISSION_REGISTER_SECTION),
    ).toBe(true);
    expect(canAccessSection(UserRole.PORTER, null, ADMISSIONS_SECTION)).toBe(
      false,
    );
    expect(canAccessSection(UserRole.PORTER, ['agenda'], 'agenda')).toBe(false);
  });

  it('registrar es opcional para la admisionista (D1)', () => {
    expect(
      canAccessSection(UserRole.ADMISSIONS, null, ADMISSION_REGISTER_SECTION),
    ).toBe(true);
    expect(
      canAccessSection(
        UserRole.ADMISSIONS,
        [ADMISSIONS_SECTION],
        ADMISSION_REGISTER_SECTION,
      ),
    ).toBe(false);
    expect(
      canAccessSection(
        UserRole.ADMISSIONS,
        [ADMISSIONS_SECTION],
        ADMISSIONS_SECTION,
      ),
    ).toBe(true);
  });

  it('llamar en cualquier orden es una llave que se da (D8)', () => {
    expect(
      canAccessSection(
        UserRole.ADMISSIONS,
        null,
        SECTION_ADMISSIONS_FREE_ORDER,
      ),
    ).toBe(false);
    expect(
      canAccessSection(
        UserRole.ADMISSIONS,
        [ADMISSIONS_SECTION, SECTION_ADMISSIONS_FREE_ORDER],
        SECTION_ADMISSIONS_FREE_ORDER,
      ),
    ).toBe(true);
    expect(
      canAccessSection(UserRole.ADMIN, null, SECTION_ADMISSIONS_FREE_ORDER),
    ).toBe(true);
  });

  it('crear un portero con otra sección → 400', () => {
    expect(
      checkCreate(admin, { role: UserRole.PORTER, sections: ['agenda'] }),
    ).toEqual({ reason: PORTER_ONLY_REGISTERS, status: 400 });
    expect(
      checkCreate(admin, {
        role: UserRole.PORTER,
        sections: [ADMISSION_REGISTER_SECTION],
      }),
    ).toBeNull();
    expect(
      checkCreate(admin, { role: UserRole.PORTER, sections: null }),
    ).toBeNull();
  });

  it('un administrador no se quita a sí mismo el rol; el último admin se conserva', () => {
    const self = {
      id: 'a1',
      role: UserRole.ADMIN,
      sections: null,
      isActive: true,
    };
    expect(
      checkUpdate(admin, self, { role: UserRole.ADMISSIONS })?.status,
    ).toBe(400);
    expect(
      checkKeepsAnAdmin(self, { role: UserRole.PORTER }, ['Norte'])?.reason,
    ).toMatch(/último administrador activo de Norte/);
    expect(
      checkKeepsAnAdmin(self, { isActive: false }, ['Norte'])?.status,
    ).toBe(400);
    expect(checkKeepsAnAdmin(self, { role: UserRole.PORTER }, [])).toBeNull();
    expect(checkKeepsAnAdmin(self, {}, ['Norte'])).toBeNull();
  });
});
