import { NotFoundException } from '@nestjs/common';
import { type EntityManager, In } from 'typeorm';
import { DeskFunction } from '../entities/desk-function.entity';
import { OfficeFunction } from '../entities/office-function.entity';

export const FUNCTION_NAME_MAX = 40;
export const MAX_FUNCTIONS = 50;
export const FUNCTION_NOT_FOUND = 'La función indicada no existe.';
export const TOO_MANY_FUNCTIONS = `Llegaste al máximo de ${MAX_FUNCTIONS} funciones.`;
export const FUNCTION_TAKEN = (name: string) =>
  `Ya existe la función "${name}".`;

/** Una función como la ven las pantallas, dentro de su ventanilla. */
export interface PublicFunction {
  id: string;
  name: string;
}

/** Ventanilla → lo que hace, en orden alfabético. */
export async function functionsByDesk(
  m: EntityManager,
  businessId: string,
): Promise<Map<string, PublicFunction[]>> {
  const rows = await m.find(OfficeFunction, {
    where: { function: { businessId } },
    relations: { function: true },
  });
  const result = new Map<string, PublicFunction[]>();
  for (const { officeId, function: f } of rows)
    if (f)
      result.set(officeId, [
        ...(result.get(officeId) ?? []),
        { id: f.id, name: f.name },
      ]);
  for (const list of result.values())
    list.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return result;
}

/** Reemplaza las funciones de una ventanilla (vacía = ninguna). */
export async function setDeskFunctions(
  m: EntityManager,
  businessId: string,
  officeId: string,
  functionIds: readonly string[],
) {
  const ids = [...new Set(functionIds)];
  if (
    ids.length > 0 &&
    (await m.countBy(DeskFunction, { businessId, id: In(ids) })) !== ids.length
  )
    throw new NotFoundException(FUNCTION_NOT_FOUND);
  await m.delete(OfficeFunction, { officeId });
  if (ids.length > 0)
    await m.insert(
      OfficeFunction,
      ids.map((functionId) => ({ officeId, functionId })),
    );
}

/**
 * Lo que dice el televisor antes del nombre de la ventanilla (SPEC-63, regla
 * 7): su función si es una sola; con varias, nada; sin ninguna, el servicio.
 */
export function deskLabel(
  functions: readonly string[] | undefined,
  serviceName: string,
): string {
  if (!functions || functions.length === 0) return serviceName;
  return functions.length === 1 ? functions[0] : '';
}
