/**
 * Consultorio fijo del médico (monolito: `lib/turnos/consultorio-fijo.ts`). Con
 * él, la carga de citas no le cambia la puerta aunque el reporte la traiga mal.
 *
 * Quien cambia el consultorio A MANO está corrigiendo al reporte: por eso queda
 * fijo por defecto, y el administrador lo puede desmarcar en la misma edición.
 * Sin consultorio no hay nada que fijar.
 */
export function fixedOfficeAfterEdit(edit: {
  current: boolean;
  /** Lo que marcó el administrador, si lo tocó. */
  requested?: boolean;
  changesOffice: boolean;
  /** El médico queda sin consultorio después de la edición. */
  withoutOffice: boolean;
}): boolean {
  if (edit.withoutOffice) return false;
  if (edit.requested !== undefined) return edit.requested;
  return edit.changesOffice || edit.current;
}
