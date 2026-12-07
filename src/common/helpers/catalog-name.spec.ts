import { catalogNameKey, sanitizeName, sortByName } from './catalog-name';

describe('Nombres del catálogo del médico (SPEC-05)', () => {
  it('se guardan sin espacios de sobra', () => {
    expect(sanitizeName('  Ruta   materna ')).toBe('Ruta materna');
    expect(sanitizeName('PYM')).toBe('PYM');
    expect(sanitizeName('Crónicos\t\tadultos')).toBe('Crónicos adultos');
  });

  it('se comparan sin mayúsculas ni espacios de sobra', () => {
    expect(catalogNameKey(' CRÓNICOS ')).toBe(catalogNameKey('crónicos'));
    expect(catalogNameKey('Ruta  materna')).toBe(
      catalogNameKey('ruta materna'),
    );
    expect(catalogNameKey('Pediatría')).not.toBe(catalogNameKey('Pediatria'));
  });

  it('se ordenan por nombre en español', () => {
    const names = sortByName([
      { name: 'Zeta' },
      { name: 'Ácido' },
      { name: 'Beta' },
      { name: 'alfa' },
    ]).map((item) => item.name);
    expect(names).toEqual(['Ácido', 'alfa', 'Beta', 'Zeta']);
  });
});
