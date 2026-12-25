/**
 * El horario del soporte (SPEC-58): lo fija el dueño y es el de la empresa, no
 * el de cada negocio. Aquí, qué rige cada día, cuándo se vuelve a abrir y cómo
 * se dice. Funciones puras: el horario guardado lo trae `SupportHoursService`.
 */
import {
  addDays,
  instantOf,
  isValidDate,
  time12,
  wallClockOf,
} from '../../appointments/helpers/local-time';
import { toMinutes } from '../../settings/helpers/shifts';
import { isColombianHoliday } from './colombian-holidays';

export const SUPPORT_TIME_ZONE = 'America/Bogota';

export interface SupportShift {
  from: string;
  to: string;
}

export interface SupportWeekDay {
  /** 0 domingo … 6 sábado. */
  day: number;
  shifts: SupportShift[];
}

/** Una fecha o un rango. Manda sobre los festivos y sobre la semana. */
export interface SupportSpecialDay {
  from: string;
  to: string;
  /** Vacío: cerrado. */
  shifts: SupportShift[];
  note: string;
}

export interface SupportHoursConfig {
  /** El día que falta está cerrado. */
  week: SupportWeekDay[];
  closedOnHolidays: boolean;
  specialDays: SupportSpecialDay[];
  /** Los avisos suenan también fuera de horario. */
  ringOffHours: boolean;
  /** Fuera de horario se siguen recibiendo tickets y mensajes. */
  acceptsOffHours: boolean;
}

export const SUPPORT_HOURS_LIMITS = {
  shiftsPerDay: 3,
  specialDays: 60,
  specialDayLength: 366,
  noteLength: 60,
} as const;

const OFFICE_SHIFTS: readonly SupportShift[] = [
  { from: '08:00', to: '12:00' },
  { from: '14:00', to: '18:00' },
];

/** El de partida, hasta que el dueño guarde el suyo. */
export const FIRST_SUPPORT_HOURS: SupportHoursConfig = {
  week: [1, 2, 3, 4, 5].map((day) => ({ day, shifts: [...OFFICE_SHIFTS] })),
  closedOnHolidays: true,
  specialDays: [],
  ringOffHours: true,
  acceptsOffHours: false,
};

export interface SupportSchedule {
  /** Se está atendiendo ahora. */
  attending: boolean;
  /** Se pueden abrir tickets y escribir en los que no tienen prioridad. */
  receiving: boolean;
  /** Cuándo termina la jornada en curso; null si no hay ninguna. */
  until: string | null;
  /** Cuándo empieza la siguiente; null si se está atendiendo o no hay ninguna a la vista. */
  opensAt: string | null;
  /** Hoy está cerrado por ser festivo. */
  holiday: boolean;
  /** Hoy está cerrado por un día especial. */
  closure: { note: string | null } | null;
  /** El horario completo, listo para mostrar. */
  hours: string;
  /** El próximo día especial, listo para mostrar. */
  upcoming: string | null;
}

/** Con cuánta anticipación se anuncia un día especial. */
const ANNOUNCED_DAYS = 15;
/** Hasta dónde se busca la próxima apertura. */
const MAX_DAYS_AHEAD = 2 * 366;

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

const isoOf = (date: string, time: string) =>
  instantOf(date, time, SUPPORT_TIME_ZONE).toISOString();

const byStart = (a: { from: string }, b: { from: string }) =>
  a.from < b.from ? -1 : a.from > b.from ? 1 : 0;

const specialDayOn = (config: SupportHoursConfig, date: string) =>
  config.specialDays.find((d) => d.from <= date && date <= d.to);

const isHolidayClosure = (config: SupportHoursConfig, date: string) =>
  config.closedOnHolidays && isColombianHoliday(date);

/** Lo que rige ese día: el especial, el festivo o la semana, en ese orden. */
function shiftsOn(
  config: SupportHoursConfig,
  date: string,
): readonly SupportShift[] {
  const special = specialDayOn(config, date);
  if (special) return special.shifts;
  if (isHolidayClosure(config, date)) return [];
  const day = weekday(date);
  return config.week.find((d) => d.day === day)?.shifts ?? [];
}

export function supportSchedule(
  config: SupportHoursConfig,
  now = new Date(),
): SupportSchedule {
  const { date, time } = wallClockOf(now, SUPPORT_TIME_ZONE);
  const special = specialDayOn(config, date);
  const current = shiftsOn(config, date).find(
    (s) => s.from <= time && time < s.to,
  );
  return {
    attending: Boolean(current),
    receiving: Boolean(current) || config.acceptsOffHours,
    until: current ? isoOf(date, current.to) : null,
    opensAt: current ? null : nextOpening(config, date, time),
    holiday: !special && isHolidayClosure(config, date),
    closure:
      special && !special.shifts.length ? { note: special.note || null } : null,
    hours: hoursText(config),
    upcoming: upcomingText(config, date),
  };
}

function nextOpening(
  config: SupportHoursConfig,
  today: string,
  time: string,
): string | null {
  const later = shiftsOn(config, today).find((s) => time < s.from);
  if (later) return isoOf(today, later.from);
  let date = today;
  for (let i = 0; i < MAX_DAYS_AHEAD; i += 1) {
    date = addDays(date, 1);
    const [first] = shiftsOn(config, date);
    if (first) return isoOf(date, first.from);
  }
  return null;
}

// --- Cómo se dice ---

const DAY_NAMES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];
/** La semana empieza el lunes. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const listed = (items: readonly string[]) =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;

const shiftsText = (shifts: readonly SupportShift[]) =>
  listed(shifts.map((s) => `de ${time12(s.from)} a ${time12(s.to)}`));

/** «De lunes a viernes», «lunes, miércoles y viernes», «todos los días». */
function daysText(positions: readonly number[]): string {
  if (positions.length === WEEK_ORDER.length) return 'todos los días';
  const names = positions.map((p) => DAY_NAMES[WEEK_ORDER[p]]);
  const inARow = positions.every((p, i) => p === positions[0] + i);
  return inARow && names.length > 2
    ? `de ${names[0]} a ${names[names.length - 1]}`
    : listed(names);
}

const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** «De lunes a viernes, de 8:00 a. m. a 5:00 p. m.; sábado, de…, salvo festivos». */
export function hoursText(config: SupportHoursConfig): string {
  const groups = new Map<string, number[]>();
  WEEK_ORDER.forEach((day, position) => {
    const shifts = config.week.find((d) => d.day === day)?.shifts ?? [];
    if (!shifts.length) return;
    const text = shiftsText(shifts);
    groups.set(text, [...(groups.get(text) ?? []), position]);
  });
  const week = [...groups]
    .map(([shifts, positions]) => `${daysText(positions)}, ${shifts}`)
    .join('; ');
  return capitalized(
    `${week}, ${config.closedOnHolidays ? 'salvo festivos' : 'también en festivos'}`,
  );
}

const DAY_AND_MONTH = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'long',
});
const dayAndMonth = (date: string) =>
  DAY_AND_MONTH.format(new Date(`${date}T12:00:00Z`));

const datesText = ({ from, to }: { from: string; to: string }) =>
  from === to
    ? `el ${DAY_NAMES[weekday(from)]} ${dayAndMonth(from)}`
    : `del ${dayAndMonth(from)} al ${dayAndMonth(to)}`;

/** Se avisa con tiempo: quien necesite algo, lo pide antes. */
function upcomingText(
  config: SupportHoursConfig,
  today: string,
): string | null {
  const limit = addDays(today, ANNOUNCED_DAYS);
  const next = config.specialDays.find(
    (d) => d.from > today && d.from <= limit,
  );
  if (!next) return null;
  const what = next.shifts.length
    ? `atendemos ${shiftsText(next.shifts)}`
    : 'no atendemos';
  const text = capitalized(`${datesText(next)} ${what}`);
  if (next.note) return `${text} (${next.note}).`;
  return text.endsWith('.') ? text : `${text}.`;
}

/** Lo que lee quien intenta escribir con el soporte cerrado. */
export function closedText(
  { opensAt }: Pick<SupportSchedule, 'opensAt'>,
  now = new Date(),
): string {
  if (!opensAt) return 'No estamos en servicio por ahora.';
  const today = wallClockOf(now, SUPPORT_TIME_ZONE).date;
  const { date, time } = wallClockOf(new Date(opensAt), SUPPORT_TIME_ZONE);
  const day =
    date === today
      ? 'hoy'
      : date === addDays(today, 1)
        ? 'mañana'
        : datesText({ from: date, to: date });
  return `No estamos en servicio. Volvemos ${day} a las ${time12(time)}`;
}

// --- Lo que se guarda ---

/** En orden, sin espacios de sobra y sin los días especiales que ya pasaron. */
export function tidySupportHours(
  config: SupportHoursConfig,
  now = new Date(),
): SupportHoursConfig {
  const today = wallClockOf(now, SUPPORT_TIME_ZONE).date;
  const ordered = (shifts: readonly SupportShift[]) =>
    shifts.map(({ from, to }) => ({ from, to })).sort(byStart);
  return {
    week: config.week
      .filter((d) => d.shifts.length)
      .map(({ day, shifts }) => ({ day, shifts: ordered(shifts) }))
      .sort((a, b) => a.day - b.day),
    closedOnHolidays: config.closedOnHolidays,
    specialDays: config.specialDays
      .filter((d) => d.to >= today)
      .map(({ from, to, shifts, note }) => ({
        from,
        to,
        shifts: ordered(shifts),
        note: note.trim(),
      }))
      .sort(byStart),
    ringOffHours: config.ringOffHours,
    acceptsOffHours: config.acceptsOffHours,
  };
}

function shiftsProblem(
  shifts: readonly SupportShift[],
  /** «lunes», «24 de diciembre». */
  day: string,
): string | null {
  const ordered = [...shifts].sort(byStart);
  for (const [i, { from, to }] of ordered.entries()) {
    const start = toMinutes(from);
    const end = toMinutes(to);
    if (!Number.isFinite(start) || !Number.isFinite(end))
      return `Las horas del ${day} deben tener el formato HH:MM.`;
    if (end <= start)
      return `La atención del ${day} tiene que terminar después de empezar (${time12(from)} a ${time12(to)}).`;
    if (i > 0 && start < toMinutes(ordered[i - 1].to))
      return `Las horas del ${day} se cruzan.`;
  }
  return null;
}

/** El primer problema del horario, o null. */
export function supportHoursProblem(config: SupportHoursConfig): string | null {
  const days = config.week.map((d) => d.day);
  if (new Set(days).size !== days.length)
    return 'Un día de la semana viene repetido.';
  for (const { day, shifts } of config.week) {
    const problem = shiftsProblem(shifts, DAY_NAMES[day]);
    if (problem) return problem;
  }
  if (!config.week.some((d) => d.shifts.length))
    return 'Deja al menos un día de la semana con horario. Para cerrar unos días, agrégalos en los días especiales.';

  const special = [...config.specialDays].sort(byStart);
  for (const [i, day] of special.entries()) {
    if (!isValidDate(day.from) || !isValidDate(day.to))
      return 'Un día especial tiene una fecha que no existe.';
    if (day.to < day.from)
      return `El día especial que empieza el ${dayAndMonth(day.from)} tiene que terminar ese día o después.`;
    if (lengthOf(day) > SUPPORT_HOURS_LIMITS.specialDayLength)
      return `Un día especial puede durar hasta ${SUPPORT_HOURS_LIMITS.specialDayLength} días.`;
    if (i > 0 && day.from <= special[i - 1].to)
      return `El ${dayAndMonth(day.from)} ya está en otro día especial.`;
    const problem = shiftsProblem(day.shifts, dayAndMonth(day.from));
    if (problem) return problem;
  }
  return null;
}

const DAY_MS = 86_400_000;
const lengthOf = ({ from, to }: { from: string; to: string }) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
