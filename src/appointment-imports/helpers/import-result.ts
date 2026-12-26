/**
 * Lo que se le dice al operador al terminar la carga
 * (`resultado-de-carga.ts`) y lo que queda en el registro de actividad
 * (`rastro-importacion.ts`). El hospital pidió "éxito o errores claros, nada
 * más": el detalle sigue en el resumen y en el evento. Puro.
 */
import { Shift } from '../../professionals/interfaces/shift';
import type { FormatUsed } from '../interfaces/import-format';

export interface ReportAndManual {
  report: string;
  manual: string;
  manualInactive?: boolean;
}

export interface FixedOfficeKept {
  professional: string;
  reported: string;
  fixed: string;
}

export interface ShiftAdjustment {
  professional: string;
  before: Shift;
  after: Shift;
}

export interface RowRejection {
  row: number;
  patient?: string;
  reason: string;
}

export interface SummaryForResult {
  dates: readonly string[];
  created: number;
  updated: number;
  skipped: number;
  professionals: number;
  errors: readonly RowRejection[];
  hidden: { appointments: number; professionals: readonly string[] };
  fixedOfficeKept: readonly FixedOfficeKept[];
  notMoved: readonly string[];
  joined: readonly ReportAndManual[];
  similar: readonly ReportAndManual[];
  /** SPEC-49: con qué formato se leyó, las que cambiaron de hora y los médicos sin consultorio. */
  format: FormatUsed;
  moved: number;
  toConfigure: readonly { id: string; name: string }[];
  /** SPEC-62: consultorios nuevos sin sala de espera. */
  withoutRoom: readonly string[];
}

export type ImportTone = 'success' | 'with-problems' | 'nothing';

export interface ImportResult {
  tone: ImportTone;
  title: string;
  message: string;
  /** Aparte y sin tono de error: guardadas pero ocultas. */
  hiddenNotice: string | null;
  /** Neutros: consultorio fijo, no movidos, unidos, parecidos. */
  notices: string[];
}

export function importResult(
  summary: SummaryForResult,
  today: string,
): ImportResult {
  const tone = toneOf(summary);
  return {
    tone,
    title: TITLES[tone](summary.errors.length),
    message: messageOf(summary, today),
    hiddenNotice: hiddenNotice(summary.hidden),
    notices: notices(summary),
  };
}

const TITLES: Record<ImportTone, (problems: number) => string> = {
  success: () => 'Agenda cargada',
  'with-problems': (n) =>
    `Agenda cargada con ${n} ${plural(n, 'problema', 'problemas')}`,
  nothing: () => 'No se cargó ninguna cita',
};

const inAgenda = (s: SummaryForResult) =>
  s.created + s.updated + s.moved + s.skipped;
const saved = (s: SummaryForResult) => inAgenda(s) + s.hidden.appointments;

function toneOf(summary: SummaryForResult): ImportTone {
  if (saved(summary) === 0) return 'nothing';
  return summary.errors.length > 0 ? 'with-problems' : 'success';
}

function messageOf(summary: SummaryForResult, today: string): string {
  if (saved(summary) === 0) {
    const none = 'Ninguna cita del archivo entró a la agenda.';
    return summary.errors.length > 0
      ? `${none} Revisa los problemas de abajo.`
      : none;
  }
  const loaded = whichAgenda(summary.dates, today);
  const future = futureNotice(summary.dates, today);
  if (inAgenda(summary) === 0) return `${loaded}.${future}`;
  return `${loaded}: ${howMany(summary)}.${future}`;
}

function whichAgenda(dates: readonly string[], today: string): string {
  if (dates.length === 1)
    return `Agenda del ${writtenDay(dates[0], today)} cargada`;
  const range = `del ${writtenDay(dates[0], today)} al ${writtenDay(dates[dates.length - 1], today)}`;
  return `Agenda de ${dates.length} días cargada (${range})`;
}

function howMany(summary: SummaryForResult): string {
  const n = inAgenda(summary);
  const patients = `${n} ${plural(n, 'paciente', 'pacientes')}`;
  if (!summary.professionals) return patients;
  return `${patients} con ${summary.professionals} ${plural(summary.professionals, 'médico', 'médicos')}`;
}

function futureNotice(dates: readonly string[], today: string): string {
  if (!dates.some((d) => d > today)) return '';
  return dates.length === 1
    ? ' Se verá ese día en la agenda.'
    : ' Cada día se verá en su fecha en la agenda.';
}

function hiddenNotice(hidden: SummaryForResult['hidden']): string | null {
  if (hidden.appointments === 0) return null;
  const one = hidden.appointments === 1;
  const count = one
    ? '1 cita se guardó pero no se ve'
    : `${hidden.appointments} citas se guardaron pero no se ven`;
  const when = one ? 'Aparecerá' : 'Aparecerán';
  return `${count} porque su médico, consultorio o servicio está desactivado: ${writtenList(hidden.professionals)}. ${when} cuando el administrador lo active.`;
}

function notices(summary: SummaryForResult): string[] {
  // El sistema por su nombre; un formato propio, "el archivo".
  const known = summary.format.source === 'builtin';
  const From = known ? summary.format.name : 'El archivo';
  const from = known ? summary.format.name : 'el archivo';
  const { moved, toConfigure } = summary;
  return [
    ...(moved > 0
      ? [
          `${moved} ${plural(moved, 'cita cambió', 'citas cambiaron')} de hora o de día: se ${plural(moved, 'movió', 'movieron')}, no se ${plural(moved, 'repitió', 'repitieron')}.`,
        ]
      : []),
    ...(toConfigure.length > 0
      ? [
          `Sin consultorio no se puede llamar a los pacientes. Asígnaselo en Profesionales a: ${writtenList(toConfigure.map((p) => p.name))}.`,
        ]
      : []),
    ...(summary.withoutRoom.length > 0
      ? [
          `Elige en Consultorios la sala de espera de: ${writtenList(summary.withoutRoom)}. Mientras tanto, sus llamados no salen en ningún televisor.`,
        ]
      : []),
    ...summary.fixedOfficeKept.map(
      (k) =>
        `${From} trajo a ${k.professional} en ${k.reported}; se dejó en ${k.fixed} (consultorio fijo).`,
    ),
    ...summary.notMoved.map(
      (name) =>
        `${name} se dejó en su consultorio: ${from} lo traía en uno fuera de uso y tiene pacientes en la sala.`,
    ),
    ...summary.joined.map(
      (j) =>
        `${j.manual}, creado a mano, llegó en ${from}: se unió y aparece una sola vez.`,
    ),
    ...summary.similar.map((s) =>
      s.manualInactive
        ? `${From} trajo a ${s.report}; ${s.manual} (creado a mano) se llama igual pero está desactivado, así que no se unieron: revísalo en Profesionales.`
        : `${From} trajo a ${s.report}, parecido a ${s.manual} (creado a mano). No se unieron: revísalo en Profesionales.`,
    ),
  ];
}

/** "PACIENTE (fila 45): motivo". */
export function rejectionLine(rejection: RowRejection): string {
  const where = rejection.patient
    ? `${rejection.patient} (fila ${rejection.row})`
    : `Fila ${rejection.row}`;
  return `${where}: ${rejection.reason}`;
}

const longDate = new Intl.DateTimeFormat('es-CO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "lunes 8 de diciembre"; con el año solo si no es el actual. */
export function writtenDay(date: string, today: string): string {
  const full = longDate.format(new Date(`${date}T12:00:00Z`)).replace(',', '');
  return date.slice(0, 4) === today.slice(0, 4)
    ? full.replace(/ de \d{4}$/, '')
    : full;
}

/** "a", "a y b", "a, b y c". */
export function writtenList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** El detalle del evento `CITAS_IMPORTADAS`: cifras y catálogo, sin pacientes. */
export function importDetail(summary: {
  importId: string;
  format: FormatUsed;
  dates: readonly string[];
  rowsRead: number;
  created: number;
  updated: number;
  moved: number;
  skipped: number;
  errors: readonly unknown[];
  hidden: { appointments: number; professionals: readonly string[] };
  notIncluded: number;
  catalog: {
    services: readonly string[];
    offices: readonly string[];
    professionals: readonly string[];
    aliases: readonly string[];
  };
  joined: readonly ReportAndManual[];
  similar: readonly ReportAndManual[];
  fixedOfficeKept: readonly FixedOfficeKept[];
  notMoved: readonly string[];
  shiftsAdjusted: readonly ShiftAdjustment[];
}): Record<string, unknown> {
  const ifAny = (key: string, list: readonly unknown[]) =>
    list.length > 0 ? { [key]: list } : {};
  return {
    importId: summary.importId,
    format: summary.format.name,
    dates: summary.dates,
    rowsRead: summary.rowsRead,
    created: summary.created,
    updated: summary.updated,
    skipped: summary.skipped,
    errors: summary.errors.length,
    notIncluded: summary.notIncluded,
    ...(summary.moved ? { moved: summary.moved } : {}),
    ...(summary.hidden.appointments
      ? { hidden: summary.hidden.appointments }
      : {}),
    ...ifAny('hiddenProfessionals', summary.hidden.professionals),
    ...ifAny('servicesCreated', summary.catalog.services),
    ...ifAny('officesCreated', summary.catalog.offices),
    ...ifAny('professionalsCreated', summary.catalog.professionals),
    ...ifAny('aliasesCreated', summary.catalog.aliases),
    ...ifAny(
      'joined',
      summary.joined.map((j) => `${j.report} -> ${j.manual}`),
    ),
    ...ifAny(
      'similar',
      summary.similar.map((s) => `${s.report} ~ ${s.manual}`),
    ),
    ...ifAny(
      'fixedOfficeKept',
      summary.fixedOfficeKept.map(
        (k) => `${k.professional}: ${k.reported} -> se dejó en ${k.fixed}`,
      ),
    ),
    ...ifAny('notMoved', summary.notMoved),
    ...ifAny(
      'shiftsAdjusted',
      summary.shiftsAdjusted.map(
        (s) => `${s.professional}: ${s.before} -> ${s.after}`,
      ),
    ),
  };
}
