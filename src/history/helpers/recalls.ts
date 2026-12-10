/**
 * La columna "Rellamados" del Historial y los Reportes (SPEC-27, D3).
 * Portado de `lib/turnos/rellamados.ts`.
 *
 * Volver a llamar no deja huella en el turno (solo guarda el último cierre);
 * lo que queda es el evento `TURNO_RECUPERADO` (SPEC-15). Aquí se convierte
 * en un texto corto por turno: "CONS 04 · 10:30, CONS 02 · 11:00". Va por
 * `ticketId`: el código se repite entre días. Este backend no tiene
 * "Retroceder", así que no hay marcas "(deshecho)".
 */
import { wallClockOf } from '../../appointments/helpers/local-time';

export interface RecallMark {
  ticketId: string;
  at: Date;
  /** Donde se volvió a llamar. */
  office: string | null;
}

/** Por cada turno con rellamados, su texto. Los demás no aparecen. */
export function recallTexts(
  marks: readonly RecallMark[],
  timeZone: string,
): Map<string, string> {
  const byTicket = new Map<string, string[]>();
  for (const mark of [...marks].sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  )) {
    const text = `${mark.office ?? 'Sin consultorio'} · ${wallClockOf(mark.at, timeZone).time}`;
    const list = byTicket.get(mark.ticketId) ?? [];
    list.push(text);
    byTicket.set(mark.ticketId, list);
  }
  return new Map([...byTicket].map(([id, list]) => [id, list.join(', ')]));
}

/** Lo que guardó SPEC-15 en `detail`, leído sin fiarse de su forma. */
export function markOf(event: {
  occurredAt: Date;
  detail: Record<string, unknown> | null;
}): RecallMark | null {
  const ticketId = event.detail?.ticketId;
  if (typeof ticketId !== 'string') return null;
  const office = event.detail?.consultorio;
  return {
    ticketId,
    at: event.occurredAt,
    office: typeof office === 'string' ? office : null,
  };
}
