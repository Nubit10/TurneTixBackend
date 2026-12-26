/**
 * LO QUE RECIBE UN TELEVISOR QUE NO MUESTRA TODO (SPEC-30, regla 16, con las
 * reglas 11–15 de SPEC-21). Puro: lo arma la caché del filtro
 * (`ScreenFilterService`) una vez por cambio, y lo consultan la foto y el
 * canal del televisor en cada casilla y cada aviso.
 *
 * UN TELEVISOR QUE MUESTRA TODO sale de aquí intacto: el mismo arreglo, el
 * mismo aviso, los mismos ajustes.
 */
import type { BoardSlot } from '../../board/helpers/board-photo';
import type { RealtimeEvent } from '../../realtime/interfaces/realtime-event';

export interface ScreenFilter {
  /**
   * Televisor → los consultorios y ventanillas que muestra (SPEC-62). El que no
   * está aquí muestra todo: solo pasa con la base fallando.
   */
  offices: ReadonlyMap<string, ReadonlySet<string>>;
  /** SPEC-35: televisores de publicidad (sin Turnos): ni casillas ni llamados. */
  adsOnly: ReadonlySet<string>;
}

export const NO_FILTER: ScreenFilter = {
  offices: new Map(),
  adsOnly: new Set(),
};

type Filterable = Pick<BoardSlot, 'officeId'>;

/** Si la casilla, de consultorio o de ventanilla, sale en ESE televisor. */
export function slotForScreen(
  slot: Filterable,
  screenId: string,
  filter: ScreenFilter,
): boolean {
  const offices = filter.offices.get(screenId);
  return !offices || offices.has(slot.officeId);
}

/** Las casillas de ESE televisor. Si muestra todo: el MISMO arreglo, intacto. */
export function slotsForScreen<S extends Filterable>(
  slots: S[],
  screenId: string,
  filter: ScreenFilter,
): S[] {
  if (filter.adsOnly.has(screenId)) return [];
  if (!filter.offices.has(screenId)) return slots;
  return slots.filter((s) => slotForScreen(s, screenId, filter));
}

/**
 * El aviso para ESE televisor, o null si no le toca. Solo se filtra el
 * llamado, que lleva al paciente; lo demás pasa siempre (liberar una casilla
 * que el televisor no tiene no hace nada). Al de publicidad (SPEC-35) no le
 * llegan ni el llamado ni la prueba de voz.
 */
export function eventForScreen(
  event: RealtimeEvent,
  screenId: string,
  filter: ScreenFilter,
  /** SPEC-38, D5: el aparato sin voz no recibe la voz ni la prueba. */
  voice = true,
): RealtimeEvent | null {
  const out = eventWithVoice(event, screenId, filter);
  if (voice || !out) return out;
  if (out.type === 'voice.test') return null;
  if (out.type === 'ticket.called' && out.voice) {
    const { voice: _voice, ...silent } = out;
    void _voice;
    return silent;
  }
  return out;
}

function eventWithVoice(
  event: RealtimeEvent,
  screenId: string,
  filter: ScreenFilter,
): RealtimeEvent | null {
  if (
    event.type === 'admissions.changed' ||
    event.type === 'connector.changed' ||
    event.type === 'support.changed'
  )
    return null;
  if (event.type === 'screen.changed')
    return event.screenIds.includes(screenId) ? event : null;
  if (
    filter.adsOnly.has(screenId) &&
    (event.type === 'ticket.called' || event.type === 'voice.test')
  )
    return null;
  if (event.type !== 'ticket.called') return event;
  return slotForScreen(event.slot, screenId, filter) ? event : null;
}
