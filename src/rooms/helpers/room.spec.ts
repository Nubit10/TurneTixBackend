import { repeatedRoomName, sameMembers } from './room';

describe('salas (SPEC-30)', () => {
  it('el orden tiene que traer todas, cada una una vez', () => {
    expect(sameMembers(['b', 'a'], ['a', 'b'])).toBe(true);
    expect(sameMembers(['a'], ['a', 'b'])).toBe(false);
    expect(sameMembers(['a', 'a'], ['a', 'b'])).toBe(false);
    expect(sameMembers(['a', 'c'], ['a', 'b'])).toBe(false);
  });

  it('el mensaje del nombre repetido va limpio', () => {
    expect(repeatedRoomName('  Sala   1 ')).toBe(
      'Ya existe una sala llamada "Sala 1".',
    );
  });
});
