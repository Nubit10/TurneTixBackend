import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateRoomDto } from '../dto/room.dto';
import { roomNames } from './floor';
import { repeatedRoomName, sameMembers } from './room';

describe('salas (SPEC-30)', () => {
  it('el orden tiene que traer todas, cada una una vez', () => {
    expect(sameMembers(['b', 'a'], ['a', 'b'])).toBe(true);
    expect(sameMembers(['a'], ['a', 'b'])).toBe(false);
    expect(sameMembers(['a', 'a'], ['a', 'b'])).toBe(false);
    expect(sameMembers(['a', 'c'], ['a', 'b'])).toBe(false);
  });

  it('el mensaje del nombre repetido va limpio y dice el piso', () => {
    expect(repeatedRoomName('  Sala   1 ', 2)).toBe(
      'Ya hay una sala llamada "Sala 1" en el piso 2.',
    );
  });
});

describe('el piso (SPEC-62)', () => {
  const problems = (floor: unknown) =>
    validateSync(plainToInstance(CreateRoomDto, { name: 'Sala', floor }))
      .length;

  it('es obligatorio y es un número de 1 a 99', () => {
    expect([1, 10, 99].map(problems)).toEqual([0, 0, 0]);
    expect([undefined, null, 0, 100, 1.5, '1', 'Piso 1'].map(problems)).toEqual(
      Array(7).fill(1),
    );
  });

  it('las salas de un televisor, en su orden y unidas', () => {
    const [a, b, c] = ['A', 'B', 'C'].map((name, position) => ({
      name,
      position,
    }));
    expect(roomNames([])).toBe('');
    expect(roomNames([a])).toBe('A');
    expect(roomNames([b, a])).toBe('A y B');
    expect(roomNames([c, a, b])).toBe('A, B y C');
  });
});
