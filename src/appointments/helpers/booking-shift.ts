/**
 * En qué jornada cae una hora y si al médico se le puede agendar ahí
 * (`jornadaParaAgendar`, `jornadaDeHora`, `jornadaSegunHoras`, `bloqueDeCita`,
 * `bloquesConPacientes` y `atiendeEnJornada` de `lib/turnos/tiempo.ts`).
 */
import { Shift } from '../../professionals/interfaces/shift';
import { toMinutes } from '../../settings/helpers/shifts';
import { time12 } from './local-time';

/** Una de las dos jornadas del día. */
export type Block = Shift.MORNING | Shift.AFTERNOON;

export interface BusinessHours {
  morningStart: string;
  morningEnd: string;
  afternoonStart: string;
  afternoonEnd: string;
}

export const SHIFT_LABEL: Record<Shift, string> = {
  [Shift.MORNING]: 'la jornada de la mañana',
  [Shift.AFTERNOON]: 'la jornada de la tarde',
  [Shift.FULL_DAY]: 'el día completo',
};

function within(minutes: number, start: string, end: string): boolean {
  return minutes >= toMinutes(start) && minutes < toMinutes(end);
}

/**
 * En qué jornada se puede AGENDAR esa hora, o `null` si cae fuera (antes de
 * abrir, el almuerzo o después de cerrar). Al minuto, con el fin excluido: a
 * las 12:00 la mañana ya cerró.
 */
export function blockForBooking(
  time: string,
  hours: BusinessHours,
): Block | null {
  const minutes = toMinutes(time);
  if (!Number.isFinite(minutes)) return null;
  if (within(minutes, hours.morningStart, hours.morningEnd))
    return Shift.MORNING;
  if (within(minutes, hours.afternoonStart, hours.afternoonEnd))
    return Shift.AFTERNOON;
  return null;
}

export function outsideShiftMessage(time: string, hours: BusinessHours) {
  const morning = `${time12(hours.morningStart)} a ${time12(hours.morningEnd)}`;
  const afternoon = `${time12(hours.afternoonStart)} a ${time12(hours.afternoonEnd)}`;
  return `Las ${time12(time)} están fuera de la jornada. Se agenda de ${morning} y de ${afternoon}`;
}

/**
 * De quién es esa hora del día. A diferencia de `blockForBooking` responde
 * también fuera de los rangos (el reporte trae citas a las 7:09); el hueco del
 * almuerzo no es de nadie: `null`.
 */
export function blockOfHour(time: string, hours: BusinessHours): Block | null {
  const minutes = toMinutes(time);
  if (!Number.isFinite(minutes)) return null;
  if (minutes < toMinutes(hours.morningEnd)) return Shift.MORNING;
  if (minutes >= toMinutes(hours.afternoonStart)) return Shift.AFTERNOON;
  return null;
}

/** La jornada que se deduce de las horas a las que el médico tiene pacientes. */
export function shiftFromTimes(
  times: readonly string[],
  hours: BusinessHours,
): Shift | null {
  let morning = false;
  let afternoon = false;
  for (const time of times) {
    const block = blockOfHour(time, hours);
    if (block === Shift.MORNING) morning = true;
    else if (block === Shift.AFTERNOON) afternoon = true;
  }
  if (morning && afternoon) return Shift.FULL_DAY;
  if (morning) return Shift.MORNING;
  if (afternoon) return Shift.AFTERNOON;
  return null;
}

/** Del almuerzo manda el médico: si hace la tarde, es tarde; si no, mañana alargada. */
export function blockOfAppointment(
  time: string,
  hours: BusinessHours,
  shiftOfDay: Shift | null,
): Block {
  return (
    blockOfHour(time, hours) ??
    (shiftOfDay === Shift.AFTERNOON ? Shift.AFTERNOON : Shift.MORNING)
  );
}

/** Las jornadas en las que el médico ya tiene pacientes ese día: suman, nunca restan. */
export function blocksWithPatients(
  times: readonly string[],
  hours: BusinessHours,
): Set<Block> {
  const shift = shiftFromTimes(times, hours);
  return new Set(times.map((time) => blockOfAppointment(time, hours, shift)));
}

export function worksInBlock(shift: Shift, block: Block): boolean {
  return shift === Shift.FULL_DAY || shift === block;
}

/** Dónde se le puede dar una cita ese día: las de su ficha y donde ya tiene pacientes. */
export function bookableBlocks(
  shift: Shift,
  times: readonly string[],
  hours: BusinessHours,
): Block[] {
  const busy = blocksWithPatients(times, hours);
  return ([Shift.MORNING, Shift.AFTERNOON] as Block[]).filter(
    (block) => worksInBlock(shift, block) || busy.has(block),
  );
}
