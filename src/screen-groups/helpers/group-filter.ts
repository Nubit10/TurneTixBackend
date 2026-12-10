/**
 * LO QUE UN TELEVISOR DE GRUPO RECIBE (SPEC-21, reglas 11–15; monolito:
 * `lib/pantallas/grupos/{filtro,televisor}.ts`). Puro: lo arma la caché del
 * filtro (`ScreenGroupFilterService`) una vez por cambio, y lo consultan la
 * foto y el canal del televisor en cada casilla y cada aviso.
 *
 * UN TELEVISOR SIN GRUPO sale de aquí intacto: el mismo arreglo, el mismo
 * aviso, los mismos ajustes.
 */
import {
  abbreviate,
  type Abbreviation,
  type BoardColumn,
  serviceShowIn,
} from '../../board/helpers/board-columns';
import type { BoardSlot } from '../../board/helpers/board-photo';
import type {
  RealtimeEvent,
  Slot,
} from '../../realtime/interfaces/realtime-event';
import {
  type CurrentByDoctor,
  type PreparedCoverage,
  slotVisible,
} from './coverage';
import {
  columnsWithPresentation,
  type Presentation,
  serviceLabel,
} from './presentation';

export interface GroupFilter {
  /** Televisor → su grupo. El que no está aquí muestra todo. */
  groupOfScreen: ReadonlyMap<string, string>;
  /** Grupo → su cobertura preparada (activos e inactivos). */
  coverage: ReadonlyMap<string, PreparedCoverage>;
  /** Grupo → su columna Servicio. Sin entrada: la general. */
  presentation: ReadonlyMap<string, Presentation>;
  current: CurrentByDoctor;
  /** Consultorio → médicos que hoy atienden en él (para la casilla libre). */
  doctorsByOffice: ReadonlyMap<string, readonly string[]>;
  /** Para volver a rotular la columna Servicio con la del grupo. */
  labels: {
    /** Servicio → su nombre con la abreviatura de Ajustes. */
    service: ReadonlyMap<string, string>;
    /** Médico → su programa / especialidad vigente si tiene UNO solo. */
    program: ReadonlyMap<string, string>;
    specialty: ReadonlyMap<string, string>;
  };
  /** Las columnas activas de Ajustes. */
  columns: readonly BoardColumn[];
}

export const NO_GROUPS: GroupFilter = {
  groupOfScreen: new Map(),
  coverage: new Map(),
  presentation: new Map(),
  current: new Map(),
  doctorsByOffice: new Map(),
  labels: { service: new Map(), program: new Map(), specialty: new Map() },
  columns: [],
};

/** Los nombres de servicio con su abreviatura, para `labels.service`. */
export const serviceLabels = (
  services: ReadonlyArray<{ id: string; name: string }>,
  abbreviations: readonly Abbreviation[],
) => new Map(services.map((s) => [s.id, abbreviate(s.name, abbreviations)]));

type Filterable = Pick<
  BoardSlot,
  'officeId' | 'serviceId' | 'professionalId' | 'serviceName'
>;

/** Si la casilla sale en ESE televisor. Sin grupo: siempre. */
export function slotForScreen(
  slot: Filterable,
  screenId: string,
  filter: GroupFilter,
): boolean {
  const group = filter.groupOfScreen.get(screenId);
  if (!group) return true;
  const coverage = filter.coverage.get(group);
  if (!coverage) return false;
  return slotVisible(coverage, slot, filter.current, filter.doctorsByOffice);
}

/** La columna Servicio con la del grupo. Sin presentación: la misma casilla. */
function relabel<S extends Filterable>(
  slot: S,
  presentation: Presentation | undefined,
  filter: GroupFilter,
): S {
  if (!presentation) return slot;
  const columns = columnsWithPresentation(filter.columns, presentation);
  const show = serviceShowIn(columns, slot.officeId);
  const plain = filter.labels.service.get(slot.serviceId) ?? slot.serviceName;
  const doctor = slot.professionalId;
  const serviceName = serviceLabel(show, {
    plain,
    program: doctor ? (filter.labels.program.get(doctor) ?? null) : null,
    specialty: doctor ? (filter.labels.specialty.get(doctor) ?? null) : null,
  });
  return serviceName === slot.serviceName ? slot : { ...slot, serviceName };
}

/** Las casillas de ESE televisor. Sin grupo: el MISMO arreglo, intacto. */
export function slotsForScreen<S extends Filterable>(
  slots: S[],
  screenId: string,
  filter: GroupFilter,
): S[] {
  const group = filter.groupOfScreen.get(screenId);
  if (!group) return slots;
  const presentation = filter.presentation.get(group);
  return slots
    .filter((s) => slotForScreen(s, screenId, filter))
    .map((s) => relabel(s, presentation, filter));
}

/** Las columnas de ESE televisor (las activas de Ajustes con las del grupo). */
export function columnsForScreen(
  columns: BoardColumn[],
  screenId: string,
  filter: GroupFilter,
): BoardColumn[] {
  const group = filter.groupOfScreen.get(screenId);
  const presentation = group ? filter.presentation.get(group) : undefined;
  return presentation
    ? columnsWithPresentation(columns, presentation)
    : columns;
}

/**
 * El aviso para ESE televisor, o null si no le toca. Solo se filtra el
 * llamado, que lleva al paciente; lo demás pasa siempre (liberar una casilla
 * que el televisor no tiene no hace nada).
 */
export function eventForScreen(
  event: RealtimeEvent,
  screenId: string,
  filter: GroupFilter,
): RealtimeEvent | null {
  if (event.type !== 'ticket.called') return event;
  const group = filter.groupOfScreen.get(screenId);
  if (!group) return event;
  if (!slotForScreen(event.slot, screenId, filter)) return null;
  const slot: Slot = relabel(
    event.slot,
    filter.presentation.get(group),
    filter,
  );
  return slot === event.slot ? event : { ...event, slot };
}
