/**
 * La parrilla del día (`horarioDelDia` del monolito): una columna por médico,
 * una fila por franja, y lo que no cae en ninguna celda en "fuera de horario"
 * en vez de perderse. Puro: recibe las citas y los médicos ya leídos.
 */
import { Shift } from '../../professionals/interfaces/shift';
import { toMinutes } from '../../settings/helpers/shifts';
import {
  Block,
  blockOfAppointment,
  BusinessHours,
  shiftFromTimes,
  worksInBlock,
} from './booking-shift';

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
  officeService: string | null;
  officeNumber: number | null;
  temporary: boolean;
}

export interface ScheduleItem<T> {
  professionalId: string;
  time: string;
  value: T;
}

export interface ScheduleColumn extends Omit<
  ScheduleDoctor,
  'shift' | 'officeNumber'
> {
  appointments: number;
}

export interface ScheduleBlock<T> {
  shift: Block;
  label: string;
  from: string;
  to: string;
  rows: { time: string; bookable: boolean }[];
  columns: ScheduleColumn[];
  cells: Record<string, T[]>;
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

/**
 * `doctors`: solo los que atienden ese día y son de servicios por profesional.
 * `items`: las citas vivas del día de los médicos que atienden.
 */
export function buildSchedule<T>(input: {
  hours: BusinessHours;
  appointmentMinutes: number;
  doctors: readonly ScheduleDoctor[];
  items: readonly ScheduleItem<T>[];
}): { blocks: ScheduleBlock<T>[]; outsideHours: T[] } {
  const { hours, appointmentMinutes } = input;
  const doctors = [...input.doctors].sort(compareDoctors);
  const ids = new Set(doctors.map((d) => d.professionalId));
  // Todas: la cita de un médico sin columna (p. ej. su servicio pasó a
  // ventanilla) no se pierde, va a "fuera de horario".
  const items = [...input.items].sort((a, b) => a.time.localeCompare(b.time));

  // La jornada de HOY de cada médico, por las horas de sus citas: decide de
  // qué lado cae una cita del almuerzo.
  const timesOf = new Map<string, string[]>();
  for (const item of items)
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

  const placed = new Set<ScheduleItem<T>>();
  const definitions: { shift: Block; from: string; to: string }[] = [
    { shift: Shift.MORNING, from: hours.morningStart, to: hours.morningEnd },
    {
      shift: Shift.AFTERNOON,
      from: hours.afternoonStart,
      to: hours.afternoonEnd,
    },
  ];

  const blocks = definitions.map(({ shift, from, to }) => {
    const slots = new Set(slotsOf(from, to, appointmentMinutes));
    const ofBlock = items.filter(
      (item) => ids.has(item.professionalId) && blockOf(item) === shift,
    );
    const withPatients = new Set(ofBlock.map((item) => item.professionalId));
    const columnsOf = doctors.filter(
      (d) => worksInBlock(d.shift, shift) || withPatients.has(d.professionalId),
    );

    const times = new Set(slots);
    const cells: Record<string, T[]> = {};
    const count = new Map<string, number>();
    for (const item of ofBlock) {
      times.add(item.time);
      // Dos pacientes a la misma hora con el mismo médico caben los dos.
      (cells[`${item.professionalId}|${item.time}`] ??= []).push(item.value);
      count.set(item.professionalId, (count.get(item.professionalId) ?? 0) + 1);
      placed.add(item);
    }

    return {
      shift,
      label: BLOCK_LABEL[shift],
      from,
      to,
      rows: [...times]
        .sort((a, b) => a.localeCompare(b))
        .map((time) => ({ time, bookable: slots.has(time) })),
      columns: columnsOf.map((d) => ({
        professionalId: d.professionalId,
        name: d.name,
        serviceId: d.serviceId,
        service: d.service,
        officeId: d.officeId,
        office: d.office,
        officeService: d.officeService,
        temporary: d.temporary,
        appointments: count.get(d.professionalId) ?? 0,
      })),
      cells,
    };
  });

  return {
    blocks,
    outsideHours: items.filter((i) => !placed.has(i)).map((i) => i.value),
  };
}
