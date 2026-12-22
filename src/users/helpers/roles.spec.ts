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
} from './permission-policy';

const admin = { id: 'a1', role: UserRole.ADMIN, sections: null };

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
      checkKeepsAnAdmin(self, { role: UserRole.PORTER }, [self])?.status,
    ).toBe(400);
    const other = { ...self, id: 'a2' };
    expect(
      checkKeepsAnAdmin(self, { role: UserRole.PORTER }, [self, other]),
    ).toBeNull();
  });
});
