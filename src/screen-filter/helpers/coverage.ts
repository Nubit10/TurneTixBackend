/**
 * QUÉ MUESTRA UN TELEVISOR (SPEC-62). Puro.
 *
 * Muestra salas de espera, y de cada una, todos sus consultorios y sus
 * ventanillas. Nada más lo decide.
 *
 * El médico sigue al consultorio: la casilla sale por el consultorio en que
 * atiende HOY, sea el suyo o uno temporal.
 */
export const NAME_MAX = 60;

/** Sin espacios de más. */
export const sanitizeName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Lo que hace único al nombre: sin mayúsculas ni espacios de más. */
export const nameKeyOf = (name: string) => sanitizeName(name).toLowerCase();

/**
 * Televisor → los consultorios y ventanillas de las salas que muestra. Todos
 * entran, también el que no muestra ninguna: sin entrada es "sin filtro"
 * (`ScreenFilter.offices`), y ese no muestra nada.
 */
export function officesByScreen(
  screenIds: readonly string[],
  shown: readonly { screenId: string; roomId: string }[],
  offices: readonly { id: string; roomId: string | null }[],
): Map<string, ReadonlySet<string>> {
  const inRoom = new Map<string, string[]>();
  for (const o of offices)
    if (o.roomId) inRoom.set(o.roomId, [...(inRoom.get(o.roomId) ?? []), o.id]);
  const out = new Map(screenIds.map((id) => [id, new Set<string>()]));
  for (const { screenId, roomId } of shown)
    for (const id of inRoom.get(roomId) ?? []) out.get(screenId)?.add(id);
  return out;
}
