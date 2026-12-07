/**
 * Las jornadas del negocio y su choque con el cierre automático. Portado de
 * `guardarConfiguracion` y `lib/validators/reglas-de-cierre.ts` del monolito.
 */

/** "HH:MM" estricto de 24 horas: rechaza " 12:40", "9:00" y "24:00". */
export const STRICT_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const toMinutes = (time: string): number => {
  if (!STRICT_TIME.test(time)) return Number.NaN;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

export interface ShiftHours {
  appointmentMinutes: number;
  morningStart: string;
  morningEnd: string;
  afternoonStart: string;
  afternoonEnd: string;
}

export interface CloseRules {
  morningCutoff: string;
  afternoonCutoff: string;
  closeGraceMinutes: number;
}

/**
 * El primer problema del horario, o null. Se validan JUNTAS: cada hora puede
 * ser válida y aun así dejar un horario imposible.
 */
export function shiftProblem(next: ShiftHours): string | null {
  const shifts = [
    { name: 'la mañana', from: next.morningStart, to: next.morningEnd },
    { name: 'la tarde', from: next.afternoonStart, to: next.afternoonEnd },
  ];
  for (const shift of shifts) {
    const from = toMinutes(shift.from);
    const to = toMinutes(shift.to);
    if (!Number.isFinite(from) || !Number.isFinite(to))
      return `Las horas de ${shift.name} deben tener el formato HH:MM.`;
    if (to <= from)
      return `La jornada de ${shift.name} tiene que terminar después de empezar.`;
    if (to - from < next.appointmentMinutes)
      return `En la jornada de ${shift.name} no cabe ni una consulta de ${next.appointmentMinutes} minutos.`;
  }
  if (toMinutes(next.afternoonStart) < toMinutes(next.morningEnd))
    return 'La jornada de la tarde no puede empezar antes de que termine la de la mañana.';
  return null;
}

const ENDS_AGAINST_CUTOFF = [
  { end: 'morningEnd', cutoff: 'morningCutoff', name: 'de la mañana' },
  { end: 'afternoonEnd', cutoff: 'afternoonCutoff', name: 'de la tarde' },
] as const;

/**
 * Un fin de jornada que CAMBIA no puede quedar después del tope del cierre
 * automático: sus turnos se cerrarían antes de que termine la consulta. Solo
 * se mira lo que cambia, para no bloquear un guardado de otra cosa.
 */
export function endAfterCutoffProblem(
  changes: Partial<Pick<ShiftHours, 'morningEnd' | 'afternoonEnd'>>,
  current: Pick<ShiftHours, 'morningEnd' | 'afternoonEnd'>,
  rules: CloseRules,
): string | null {
  const clash = ENDS_AGAINST_CUTOFF.find(({ end, cutoff }) => {
    const next = changes[end];
    return (
      next !== undefined &&
      next !== current[end] &&
      toMinutes(next) > toMinutes(rules[cutoff])
    );
  });
  if (!clash) return null;
  return `El cierre automático ${clash.name} es a las ${rules[clash.cutoff]}; súbelo en Cierre automático de turnos antes de cambiar el fin de la jornada.`;
}

/** Cada tope no antes del fin de su jornada. */
export function cutoffProblem(
  rules: CloseRules,
  ends: Pick<ShiftHours, 'morningEnd' | 'afternoonEnd'>,
): string | null {
  if (toMinutes(rules.morningCutoff) < toMinutes(ends.morningEnd))
    return 'El cierre de los turnos de la mañana no puede ser antes del fin de la jornada de la mañana.';
  if (toMinutes(rules.afternoonCutoff) < toMinutes(ends.afternoonEnd))
    return 'El cierre de los turnos de la tarde no puede ser antes del fin de la jornada de la tarde.';
  return null;
}
