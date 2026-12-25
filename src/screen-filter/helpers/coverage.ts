/**
 * QUÉ CONSULTORIOS MUESTRA UN TELEVISOR (SPEC-38). Puro.
 *
 * - `room`: los consultorios de su sala;
 * - `offices`: los elegidos, de cualquier sala;
 * - `all`: todo el negocio (no pasa por aquí: no filtra);
 * - `none`: ninguno (SPEC-41: solo ventanillas de admisión).
 *
 * El médico sigue al consultorio: la casilla sale por el consultorio en que
 * atiende HOY, sea el suyo o uno temporal.
 */
import { ScreenShow } from '../../screens/interfaces/screen-show';

export const NAME_MAX = 60;
export const MAX_SCREEN_OFFICES = 300;

export const NO_OFFICES = 'Elige al menos un consultorio para este televisor.';
export const OFFICES_ONLY_WHEN_CHOSEN =
  'Los consultorios se eligen solo con "Elegir consultorios".';
export const NOTHING_SHOWN =
  'El televisor tiene que mostrar consultorios, ventanillas o las dos cosas.';
export const UNKNOWN_OFFICE =
  'Uno de los consultorios elegidos no existe. Recarga la página.';

/** Sin espacios de más. */
export const sanitizeName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Lo que hace único al nombre: sin mayúsculas ni espacios de más. */
export const nameKeyOf = (name: string) => sanitizeName(name).toLowerCase();

export type ShowCheck =
  { show: ScreenShow; officeIds: string[] } | { problem: string };

/**
 * Lo que se guarda, o por qué no. `officeIds` solo con `offices` (al menos
 * uno, sin repetir, todos del negocio).
 */
export function checkShow(
  show: ScreenShow,
  officeIds: readonly string[] | undefined,
  known: ReadonlySet<string>,
): ShowCheck {
  if (show !== ScreenShow.OFFICES)
    return officeIds?.length
      ? { problem: OFFICES_ONLY_WHEN_CHOSEN }
      : { show, officeIds: [] };
  const ids = [...new Set(officeIds ?? [])];
  if (ids.length === 0) return { problem: NO_OFFICES };
  if (ids.some((id) => !known.has(id))) return { problem: UNKNOWN_OFFICE };
  return { show, officeIds: ids };
}

/**
 * SPEC-44, regla 9: lo que el televisor no tiene no se le agrega después. El
 * problema a mostrar, o null.
 */
export function addsWhatItLacks(
  before: { show: ScreenShow; showAdmissions: boolean },
  after: { show: ScreenShow; showAdmissions: boolean },
): string | null {
  if (before.show === ScreenShow.NONE && after.show !== ScreenShow.NONE)
    return 'Este televisor es solo de ventanillas: no se le pueden agregar consultorios. Vincula otro televisor.';
  if (!before.showAdmissions && after.showAdmissions)
    return 'Este televisor es solo de consultorios: no se le pueden agregar ventanillas. Vincula otro televisor.';
  return null;
}

/** SPEC-41, regla 2: consultorios, admisiones o las dos; nunca ninguna. */
export const showsNothing = (show: ScreenShow, showAdmissions: boolean) =>
  show === ScreenShow.NONE && !showAdmissions;

export interface ScreenChoice {
  id: string;
  show: ScreenShow;
  roomId: string;
  officeIds: readonly string[];
}

/**
 * Televisor → los consultorios que muestra. El que muestra todo NO entra
 * (sin entrada = sin filtro).
 */
export function officesByScreen(
  screens: readonly ScreenChoice[],
  officesByRoom: ReadonlyMap<string, readonly string[]>,
): Map<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>();
  for (const s of screens) {
    if (s.show === ScreenShow.ALL) continue;
    out.set(
      s.id,
      new Set(
        s.show === ScreenShow.ROOM
          ? (officesByRoom.get(s.roomId) ?? [])
          : s.show === ScreenShow.OFFICES
            ? s.officeIds
            : [],
      ),
    );
  }
  return out;
}

/** El aviso del panel: los consultorios que ningún televisor muestra. */
export function uncoveredOffices<O extends { id: string }>(
  offices: readonly O[],
  screens: readonly ScreenChoice[],
  officesByRoom: ReadonlyMap<string, readonly string[]>,
): O[] {
  if (screens.some((s) => s.show === ScreenShow.ALL)) return [];
  const shown = new Set(
    [...officesByScreen(screens, officesByRoom).values()].flatMap((set) => [
      ...set,
    ]),
  );
  return offices.filter((o) => !shown.has(o.id));
}
