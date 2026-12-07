import { BadRequestException } from '@nestjs/common';

/**
 * Qué programas o especialidades se le pueden dejar a un médico. Portado de
 * `programasAsignables` / `especialidadesAsignables` del monolito: una sola
 * regla, con los textos de cada catálogo.
 */
export interface AssignableItem {
  id: string;
  name: string;
  serviceId: string;
  isActive: boolean;
}

export interface CatalogLabels {
  /** "Uno de los programas elegidos ya no existe. Recarga la página." */
  missing: string;
  /** `El programa "X" es de otro servicio que el del médico.` */
  otherService: (name: string) => string;
  /** `El programa "X" está desactivado.` */
  inactive: (name: string) => string;
}

export const PROGRAM_LABELS: CatalogLabels = {
  missing: 'Uno de los programas elegidos ya no existe. Recarga la página.',
  otherService: (name) =>
    `El programa "${name}" es de otro servicio que el del médico.`,
  inactive: (name) => `El programa "${name}" está desactivado.`,
};

export const SPECIALTY_LABELS: CatalogLabels = {
  missing:
    'Una de las especialidades elegidas ya no existe. Recarga la página.',
  otherService: (name) =>
    `La especialidad "${name}" es de otro servicio que el del médico.`,
  inactive: (name) => `La especialidad "${name}" está desactivada.`,
};

/**
 * Los que quedan asignados, sin repetidos, o el rechazo (400) del primero que
 * no vale. Uno desactivado no se le da a nadie nuevo, pero tampoco se le quita
 * a quien ya lo tenía solo por volver a guardar su ficha.
 */
export function assignableItems<T extends AssignableItem>(request: {
  requestedIds: string[];
  /** Los pedidos que existen en el negocio. */
  found: T[];
  /** Los que el médico ya tiene. */
  currentIds: string[];
  serviceId: string;
  labels: CatalogLabels;
}): T[] {
  const byId = new Map(request.found.map((item) => [item.id, item]));
  return [...new Set(request.requestedIds)].map((id) => {
    const item = byId.get(id);
    if (!item) throw new BadRequestException(request.labels.missing);
    if (item.serviceId !== request.serviceId)
      throw new BadRequestException(request.labels.otherService(item.name));
    if (!item.isActive && !request.currentIds.includes(item.id))
      throw new BadRequestException(request.labels.inactive(item.name));
    return item;
  });
}
