/**
 * La agenda del día en tarjetas (SPEC-12; antes la parrilla en celdas de
 * SPEC-09, y `agenda-del-dia.ts` del monolito): una tarjeta por médico con
 * sus citas de la jornada, filtradas por un solo buscador. Puro: recibe los
 * médicos y las citas ya leídos.
 */
import { Shift } from '../../professionals/interfaces/shift';
import { AppointmentStatus } from '../interfaces/appointment-status';
import { toMinutes } from '../../settings/helpers/shifts';
import {
  Block,
  blockOfAppointment,
  BusinessHours,
  shiftFromTimes,
  worksInBlock,
} from './booking-shift';
import { normalizeDocument } from './patient-document';

const BLOCK_LABEL: Record<Block, string> = {
  [Shift.MORNING]: 'Jornada de la mañana',
  [Shift.AFTERNOON]: 'Jornada de la tarde',
};

function toTime(minutes: number): string {
  const h = String(Math.floor(minutes / 60)).padStart(2, '0');
  const m = String(minutes % 60).padStart(2, '0');
  return `${h}:${m}`;
}

/** Desde el inicio, cada `minutes`, mientras la consulta quepa COMPLETA antes del fin. */
export function slotsOf(start: string, end: string, minutes: number): string[] {
  const from = toMinutes(start);
  const to = toMinutes(end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || minutes < 1) return [];
  const slots: string[] = [];
  for (let m = from; m + minutes <= to; m += minutes) slots.push(toTime(m));
  return slots;
}

export interface ScheduleDoctor {
  professionalId: string;
  name: string;
  /** La jornada de su ficha. */
  shift: Shift;
  serviceId: string;
  service: string;
  officeId: string | null;
  office: string | null;
  officeServiceId: string | null;
  officeService: string | null;
  /** El número del consultorio del día (`effectiveNumber`). */
  officeNumber: number | null;
  temporary: boolean;
}

/** Una cita viva del día de un médico que atiende; `value` es lo que se muestra. */
export interface ScheduleItem<T> {
  professionalId: string;
  time: string;
  patientName: string;
  /** Null si el archivo de citas no lo trae (SPEC-49). */
  patientDocument: string | null;
  status: AppointmentStatus;
  value: T;
}

export type MatchedBy = 'professional' | 'office' | 'patient' | null;

export interface AgendaCard<T> extends Omit<ScheduleDoctor, 'shift'> {
  matchedBy: MatchedBy;
  attended: number;
  /** Todas las de la tarjeta con el filtro, en orden; la página se corta fuera. */
  items: T[];
}

export interface AgendaFilter {
  shift: Block;
  q?: string;
  serviceId?: string;
}

export interface Agenda<T> {
  summary: { appointments: number; attended: number; professionals: number };
  shifts: {
    shift: Block;
    label: string;
    from: string;
    to: string;
    appointments: number;
    slots: string[];
  }[];
  cards: AgendaCard<T>[];
}

/** Servicio, número de consultorio del día (sin número al final) y nombre. */
export function compareDoctors(a: ScheduleDoctor, b: ScheduleDoctor): number {
  const byService = a.service.localeCompare(b.service, 'es');
  if (byService) return byService;
  const na = a.officeNumber ?? Number.MAX_SAFE_INTEGER;
  const nb = b.officeNumber ?? Number.MAX_SAFE_INTEGER;
  if (na !== nb) return na - nb;
  return a.name.localeCompare(b.name, 'es');
}

/** Sin mayúsculas, tildes ni espacios de más: como lo escribe el operador. */
export function searchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "cons 3", "cons 03", "consultorio 3" o "3" → 3. */
const OFFICE_NUMBER = /^(?:cons\w*\.?\s*)?0*(\d+)$/;

/** Por qué sale la tarjeta entera: el texto es del médico o de su consultorio. */
export function doctorMatch(
  doctor: Pick<ScheduleDoctor, 'name' | 'office' | 'officeNumber'>,
  q: string,
): 'professional' | 'office' | null {
  if (searchText(doctor.name).includes(q)) return 'professional';
  if (doctor.office === null) return null;
  if (searchText(doctor.office).includes(q)) return 'office';
  const number = OFFICE_NUMBER.exec(q);
  if (number && doctor.officeNumber === Number(number[1])) return 'office';
  return null;
}

/** El texto está en el nombre, o sus dígitos (al menos 3) en el documento. */
export function patientMatch(
  item: Pick<ScheduleItem<unknown>, 'patientName' | 'patientDocument'>,
  q: string,
): boolean {
  if (searchText(item.patientName).includes(q)) return true;
  const digits = normalizeDocument(q);
  return digits.length >= 3 && !!item.patientDocument?.includes(digits);
}

/** El servicio de la ficha o el del consultorio donde atiende ese día. */
const ofService = (doctor: ScheduleDoctor, serviceId?: string) =>
  !serviceId ||
  doctor.serviceId === serviceId ||
  doctor.officeServiceId === serviceId;

const byTimeThenName = <T>(a: ScheduleItem<T>, b: ScheduleItem<T>) =>
  a.time.localeCompare(b.time) ||
  a.patientName.localeCompare(b.patientName, 'es');

/**
 * `doctors`: los que atienden ese día y son de servicios por profesional.
 * `items`: las citas vivas (no canceladas) del día de esos médicos.
 */
export function buildAgenda<T>(input: {
  hours: BusinessHours;
  appointmentMinutes: number;
  doctors: readonly ScheduleDoctor[];
  items: readonly ScheduleItem<T>[];
  filter: AgendaFilter;
}): Agenda<T> {
  const { hours, filter } = input;
  const q = searchText(filter.q ?? '');
  const doctors = input.doctors
    .filter((d) => ofService(d, filter.serviceId))
    .sort(compareDoctors);

  // La jornada de HOY de cada médico, por las horas de TODAS sus citas:
  // decide de qué lado cae una cita del almuerzo (como la parrilla).
  const timesOf = new Map<string, string[]>();
  for (const item of input.items)
    timesOf.set(item.professionalId, [
      ...(timesOf.get(item.professionalId) ?? []),
      item.time,
    ]);
  const shiftOfDay = new Map(
    [...timesOf].map(([id, times]) => [id, shiftFromTimes(times, hours)]),
  );
  const blockOf = (item: ScheduleItem<T>) =>
    blockOfAppointment(
      item.time,
      hours,
      shiftOfDay.get(item.professionalId) ?? null,
    );
  const itemsOf = new Map<string, ScheduleItem<T>[]>();
  for (const item of [...input.items].sort(byTimeThenName))
    itemsOf.set(item.professionalId, [
      ...(itemsOf.get(item.professionalId) ?? []),
      item,
    ]);

  const cardsOf = (block: Block): AgendaCard<T>[] =>
    doctors.flatMap((doctor) => {
      const ofBlock = (itemsOf.get(doctor.professionalId) ?? []).filter(
        (item) => blockOf(item) === block,
      );
      let matchedBy: MatchedBy = null;
      let shown = ofBlock;
      if (q) {
        matchedBy = doctorMatch(doctor, q);
        if (!matchedBy) {
          shown = ofBlock.filter((item) => patientMatch(item, q));
          if (shown.length > 0) matchedBy = 'patient';
        }
      }
      // Sin citas solo sale si se le buscó a él y trabaja esa jornada.
      const keep =
        shown.length > 0 ||
        ((matchedBy === 'professional' || matchedBy === 'office') &&
          worksInBlock(doctor.shift, block));
      if (!keep) return [];
      const { shift: _ficha, ...rest } = doctor;
      void _ficha;
      return [
        {
          ...rest,
          matchedBy,
          attended: shown.filter(
            (item) => item.status === AppointmentStatus.ATTENDED,
          ).length,
          items: shown.map((item) => item.value),
        },
      ];
    });

  const definitions: { shift: Block; from: string; to: string }[] = [
    { shift: Shift.MORNING, from: hours.morningStart, to: hours.morningEnd },
    {
      shift: Shift.AFTERNOON,
      from: hours.afternoonStart,
      to: hours.afternoonEnd,
    },
  ];
  let cards: AgendaCard<T>[] = [];
  const shifts = definitions.map(({ shift, from, to }) => {
    const ofShift = cardsOf(shift);
    if (shift === filter.shift) cards = ofShift;
    return {
      shift,
      label: BLOCK_LABEL[shift],
      from,
      to,
      appointments: ofShift.reduce((n, c) => n + c.items.length, 0),
      slots: slotsOf(from, to, input.appointmentMinutes),
    };
  });

  return {
    summary: {
      appointments: cards.reduce((n, c) => n + c.items.length, 0),
      attended: cards.reduce((n, c) => n + c.attended, 0),
      professionals: cards.filter((c) => c.items.length > 0).length,
    },
    shifts,
    cards,
  };
}

/** Un trozo de la lista: `hasMore` si quedan citas después. */
export function pageOf<T>(
  items: readonly T[],
  offset: number,
  limit: number,
): { items: T[]; hasMore: boolean } {
  return {
    items: items.slice(offset, offset + limit),
    hasMore: offset + limit < items.length,
  };
}
