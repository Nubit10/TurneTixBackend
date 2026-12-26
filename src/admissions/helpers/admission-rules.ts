/**
 * LAS REGLAS PURAS DE ADMISIONES (SPEC-36): el nombre de la persona, cuándo es
 * la misma, las ventanillas (SPEC-41; antes "puestos"), el módulo sugerido y lo
 * que se le dice a quien registra y llama.
 */

export const NAME_MIN = 2;
export const NAME_MAX = 40;
export const DESK_NAME_MAX = 40;
export const DESK_NUMBER_MAX = 999;
export const MINE_LIMIT = 30;

export const ADMISSIONS_SERVICE_NAME = 'Admisiones';
export const ADMISSIONS_PHRASE = 'admisiones, ventanilla {number}';

export const NOBODY_WAITING = 'No hay personas en espera.';
export const ROOM_NOT_FOUND = 'La sala indicada no existe.';
export const ROOM_WITHOUT_DESKS = 'Esa sala no tiene ventanillas activas.';
export const NO_ROOM_WITH_DESKS =
  'No hay ninguna sala con ventanillas activas.';
/** SPEC-47, reglas 1 y 2. */
export const CHOOSE_ADMISSION = 'Elige a qué sala va.';
/** SPEC-63: cada persona va a una ventanilla. */
export const CHOOSE_DESK = 'Elige a qué ventanilla va.';
export const DESK_OF_ANOTHER_ROOM = 'Esa ventanilla no es de esa sala.';
export const DESK_JUST_CHANGED =
  'Esa ventanilla acaba de cambiar. Elige otra vez a dónde va.';
export const FOR_ANOTHER_DESK = 'Esa persona va a otra ventanilla.';
export const NOT_YOUR_ADMISSION =
  'No puedes mandar personas a esa sala. Pide al administrador que te la habilite.';
export const DESK_NOT_FOUND = 'La ventanilla indicada no existe.';
export const DESK_INACTIVE = 'Esa ventanilla está desactivada.';
export const OTHER_ROOM =
  'Esa ventanilla es de otra sala. Elige una de tu sala o pide que te cambien de sala.';
export const ADMISSION_NOT_FOUND = 'La persona indicada no existe.';
export const ALREADY_CALLED =
  'Esta persona ya fue llamada: no se puede cambiar.';
export const NOT_YOUR_REGISTRATION = 'Solo puedes cambiar a quien registraste.';
export const NOT_YOUR_CALL = 'Esta persona la llamó otra admisionista.';
export const FREE_ORDER_ONLY = 'Tu usuario llama por orden de llegada.';
export const DESK_BUSY_NOW = 'Esa ventanilla está atendiendo a alguien.';
export const DESK_NUMBER_TAKEN = (n: number) =>
  `Ya hay una ventanilla con el número ${n}. Elige otro.`;
export const DESK_NAME_TAKEN = (name: string) =>
  `Ya hay un consultorio o ventanilla con el nombre "${name}". Elige otro nombre.`;
export const SERVICE_BY_APPOINTMENT = (name: string) =>
  `Ya existe el servicio "${name}" por cita. Cámbiale el nombre o pásalo a turnos sin cita para usarlo en admisiones.`;
/** SPEC-46: la última ventanilla activa de una sala con gente esperando. */
export const lastDeskWithPeople = (waiting: number) =>
  waiting === 1
    ? 'Es la única ventanilla activa y hay 1 persona esperando. Atiéndela primero o activa otra ventanilla.'
    : `Es la única ventanilla activa y hay ${waiting} personas esperando. Atiéndelas primero o activa otra ventanilla.`;
export const deskBusyBy = (name: string | null) =>
  name
    ? `Esa ventanilla la está usando ${name}. Elige otra.`
    : 'Esa ventanilla la está usando otra persona. Elige otra.';

/** SPEC-44: quién atiende cada ventanilla. */
export const NOT_A_CLERK =
  'Elige una admisionista activa de este negocio para la ventanilla.';
export const deskOfOther = (name: string | null) =>
  name
    ? `Esa ventanilla la atiende ${name}. Pide al administrador que te asigne una.`
    : 'Esa ventanilla la atiende otra persona. Pide al administrador que te asigne una.';
export const yourDeskIs = (name: string) =>
  `Tu ventanilla es ${name}. Pide al administrador que te la cambie en Ventanillas.`;
export const clerkBusyIn = (person: string, desk: string) =>
  `${person} está atendiendo a alguien en ${desk}. Cuando termine podrás cambiarla.`;

const LETTERS = /^[\p{L}][\p{L}\s'’-]*$/u;

/** Recorta, colapsa espacios y pone mayúscula inicial en cada palabra. */
export function properName(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) =>
      word
        .split('-')
        .map(
          (part) =>
            part.charAt(0).toLocaleUpperCase('es') +
            part.slice(1).toLocaleLowerCase('es'),
        )
        .join('-'),
    )
    .join(' ');
}

/** El problema del nombre o del apellido, o null (regla 7). */
export function namePartProblem(
  value: unknown,
  what: 'nombre' | 'apellido',
): string | null {
  if (typeof value !== 'string' || value.trim() === '')
    return `Escribe el ${what}.`;
  const clean = value.trim().replace(/\s+/g, ' ');
  if (clean.length < NAME_MIN)
    return `El ${what} debe tener al menos ${NAME_MIN} letras.`;
  if (clean.length > NAME_MAX)
    return `El ${what} no puede pasar de ${NAME_MAX} caracteres.`;
  if (!LETTERS.test(clean)) return `El ${what} solo puede tener letras.`;
  return null;
}

export { personKey } from '../../common/helpers/person-key';

/** "Juan Pérez" → { firstName: "Juan", lastName: "Pérez" } con lo guardado. */
export function splitName(
  patientName: string | null,
  first: string | null,
): { firstName: string; lastName: string } {
  const full = (patientName ?? '').trim();
  if (first && full.startsWith(`${first} `))
    return { firstName: first, lastName: full.slice(first.length + 1) };
  const [firstName = '', ...rest] = full.split(' ');
  return { firstName, lastName: rest.join(' ') };
}

/** Nombre de la ventanilla: el escrito o "Ventanilla N". */
export function deskName(name: string | null | undefined, number: number) {
  const clean = (name ?? '').trim().replace(/\s+/g, ' ');
  return clean || `Ventanilla ${number}`;
}

/** SPEC-41, regla 4: si "Ventanilla N" ya es de otro consultorio. */
export const alternativeDeskName = (number: number) =>
  `Ventanilla ${number} Admisiones`;

/** El primer número de ventanilla libre (para sugerirlo). */
export function nextDeskNumber(used: Iterable<number>): number {
  const set = new Set(used);
  let n = 1;
  while (set.has(n) && n < DESK_NUMBER_MAX) n += 1;
  return n;
}

// --- El módulo sugerido (SPEC-41, reglas 7–9) ---

/** Llamó o cerró a alguien hace poco: la ventanilla está en uso. */
export const DESK_ACTIVITY_MS = 30 * 60_000;
/** Tiene la pantalla abierta (la relee cada minuto). */
export const DESK_SEEN_MS = 3 * 60_000;

export interface ModuleLoad {
  id: string;
  waiting: number;
  desksInUse: number;
  desksActive: number;
}

/**
 * El módulo al que conviene mandar a la próxima persona: el de menor espera
 * por ventanilla en uso, contándola a ella. Sin ninguna en uso en todo el
 * negocio (empezando el día), se reparte por las activas. `own`: la sala fija
 * de quien registra manda siempre. `rooms` viene en el orden de las salas.
 */
export function suggestedRoom(
  rooms: readonly ModuleLoad[],
  own?: string | null,
): string | null {
  if (own && rooms.some((r) => r.id === own)) return own;
  const working = rooms.some((r) => r.desksInUse > 0);
  const desksOf = (r: ModuleLoad) => (working ? r.desksInUse : r.desksActive);
  let best: ModuleLoad | null = null;
  for (const room of rooms) {
    const desks = desksOf(room);
    if (desks === 0) continue;
    if (!best) {
      best = room;
      continue;
    }
    // Multiplicado en cruz: sin decimales.
    const mine = (room.waiting + 1) * desksOf(best);
    const theirs = (best.waiting + 1) * desks;
    if (mine < theirs || (mine === theirs && desks > desksOf(best)))
      best = room;
  }
  return best?.id ?? null;
}

/**
 * SPEC-47, regla 2: la admisión cuando no se dijo cuál. Solo la sala fija de
 * la cuenta o la única posible; con varias, `null`: hay que elegir.
 */
export function impliedRoom(
  rooms: readonly { id: string }[],
  own?: string | null,
): string | null {
  if (own && rooms.some((r) => r.id === own)) return own;
  return rooms.length === 1 ? rooms[0].id : null;
}

/**
 * SPEC-63, reglas 2 y 3: el puesto de cada persona entre quienes llamaría su
 * misma ventanilla (las suyas y las de la sala que no tienen ventanilla).
 * `waiting` viene en el orden en que se llama.
 */
export function deskPositions(
  waiting: ReadonlyArray<{
    id: string;
    roomId: string | null;
    deskId: string | null;
  }>,
): Map<string, number> {
  const positions = new Map<string, number>();
  const unassigned = new Map<string | null, number>();
  const assigned = new Map<string, number>();
  for (const t of waiting) {
    if (t.deskId) assigned.set(t.deskId, (assigned.get(t.deskId) ?? 0) + 1);
    else unassigned.set(t.roomId, (unassigned.get(t.roomId) ?? 0) + 1);
    positions.set(
      t.id,
      (unassigned.get(t.roomId) ?? 0) +
        (t.deskId ? (assigned.get(t.deskId) ?? 0) : 0),
    );
  }
  return positions;
}

export function waitingMinutes(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60000));
}

/**
 * Nombre y apellido de una persona (SPEC-36; SPEC-39 también en ventanilla):
 * el problema a mostrar, o los dos ya con mayúsculas.
 */
export function personNames(
  firstName: unknown,
  lastName: unknown,
): { problem: string } | { firstName: string; lastName: string } {
  const problem =
    namePartProblem(firstName, 'nombre') ??
    namePartProblem(lastName, 'apellido');
  if (problem) return { problem };
  return {
    firstName: properName(firstName as string),
    lastName: properName(lastName as string),
  };
}
