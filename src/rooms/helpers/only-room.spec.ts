import type { EntityManager } from 'typeorm';
import { fillFirstRoom, onlyRoomOf, roomForNewOffice } from './only-room';

/** Un manager de mentira: solo lo que usan estas funciones. */
function managerWith(options: {
  rooms: string[];
  isDesk?: boolean;
  loose?: { id: string; service: { isAdmissions: boolean } | null }[];
}) {
  const update = jest.fn(() => Promise.resolve());
  const manager = {
    find: (entity: { name: string }) =>
      Promise.resolve(
        entity.name === 'Room'
          ? options.rooms.map((id) => ({ id })).slice(0, 2)
          : (options.loose ?? []),
      ),
    existsBy: () => Promise.resolve(options.isDesk ?? false),
    update,
  } as unknown as EntityManager;
  return { manager, update };
}

describe('la sala de un consultorio nuevo (SPEC-57)', () => {
  it('con una sola sala es esa; sin salas o con varias no se adivina', async () => {
    expect(await onlyRoomOf(managerWith({ rooms: ['a'] }).manager, 'n')).toBe(
      'a',
    );
    expect(await onlyRoomOf(managerWith({ rooms: [] }).manager, 'n')).toBe(
      null,
    );
    expect(
      await onlyRoomOf(managerWith({ rooms: ['a', 'b'] }).manager, 'n'),
    ).toBe(null);
  });

  it('una ventanilla de admisión no hereda la sala', async () => {
    const { manager } = managerWith({ rooms: ['a'], isDesk: true });
    expect(await roomForNewOffice(manager, 'n', 's')).toBe(null);
  });

  it('la primera sala recibe los consultorios sueltos, sin las ventanillas', async () => {
    const loose = [
      { id: '1', service: null },
      { id: '2', service: { isAdmissions: true } },
      { id: '3', service: { isAdmissions: false } },
    ];
    const first = managerWith({ rooms: ['a'], loose });
    await fillFirstRoom(first.manager, 'n', 'a');
    expect(first.update).toHaveBeenCalledWith(expect.anything(), ['1', '3'], {
      roomId: 'a',
    });
    const second = managerWith({ rooms: ['a', 'b'], loose });
    await fillFirstRoom(second.manager, 'n', 'b');
    expect(second.update).not.toHaveBeenCalled();
  });
});
