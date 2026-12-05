/**
 * Qué cambió de verdad en una edición, con el antes y el después. Portado de
 * `lib/seguridad/cambios.ts`: las pantallas mandan el objeto entero al
 * guardar, así que listar las claves recibidas no sirve para auditar.
 *
 * Solo se comparan las claves que llegaron en `after`.
 */
export interface FieldChange {
  before: unknown;
  after: unknown;
}

export function changedFields<T extends object>(
  before: T,
  after: Partial<T>,
): Record<string, FieldChange> {
  const previous = new Map<string, unknown>(Object.entries(before));
  const changes: Record<string, FieldChange> = {};

  for (const [field, value] of Object.entries(after)) {
    const old = previous.get(field);
    if (isEqual(old, value)) continue;
    changes[field] = { before: old ?? null, after: value ?? null };
  }
  return changes;
}

/** Por contenido: una lista con los mismos elementos no cuenta como cambio. */
function isEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
