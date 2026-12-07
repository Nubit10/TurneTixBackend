import { Shift } from '../interfaces/shift';

/**
 * "Siempre día completo" (monolito: `lib/turnos/jornada-fija.ts`). La carga de
 * citas deduce la jornada de las horas de las citas; con la jornada fija no se
 * la toca y queda en día completo.
 */

/** Si la jornada queda fija tras editar: sin tocar el interruptor, la de antes. */
export function keepsFixedShift(edit: {
  current: boolean;
  requested?: boolean;
}): boolean {
  return edit.requested ?? edit.current;
}

/**
 * La jornada que se guarda. Fija es siempre día completo: media jornada fija
 * haría que nadie pudiera agendarle la otra mitad.
 */
export function shiftAfterEdit(edit: {
  requested?: Shift;
  fixed: boolean;
}): Shift | undefined {
  return edit.fixed ? Shift.FULL_DAY : edit.requested;
}
