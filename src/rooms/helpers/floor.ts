/**
 * EL PISO (SPEC-62): un número, nunca un texto. Es lo que une una sala de
 * espera con los televisores que la pueden mostrar. Puro.
 */
import { applyDecorators } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';

export const FLOOR_MAX = 99;
const CHOOSE_FLOOR = `Elige el piso (de 1 a ${FLOOR_MAX}).`;

/** El campo `floor` de los DTO. */
export const IsFloor = () =>
  applyDecorators(
    IsInt({ message: CHOOSE_FLOOR }),
    Min(1, { message: CHOOSE_FLOOR }),
    Max(FLOOR_MAX, { message: CHOOSE_FLOOR }),
  );

export const floorName = (floor: number) => `piso ${floor}`;

/** "a", "a y b", "a, b y c": las salas de un televisor, en su orden. */
export function roomNames(
  rooms: readonly { name: string; position: number }[],
): string {
  const names = [...rooms]
    .sort((a, b) => a.position - b.position)
    .map((r) => r.name);
  const last = names.pop() ?? '';
  return names.length ? `${names.join(', ')} y ${last}` : last;
}
