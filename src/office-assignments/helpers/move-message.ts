/**
 * El aviso al terminar de mover a un médico de consultorio
 * (`mensaje-de-movimiento.ts`): a quién, con cuántos pacientes, a qué puerta y
 * por cuánto. Lleva el servicio porque "Consultorio 1" existe en varios.
 */
import { dayAndMonth } from './office-of-day';

export type MovePeriod = { from: string; to: string } | 'usual';

export interface MoveNotice {
  professional: string;
  patients: number;
  office: string;
  service: string | null;
  period: MovePeriod;
  today: string;
  swappedWith?: readonly string[];
}

export function moveMessage(notice: MoveNotice): string {
  const destination = notice.service
    ? `${notice.office} de ${notice.service}`
    : notice.office;
  const parts = [
    `Se movió a ${notice.professional} ${withPatients(notice.patients)} al ${destination}`,
    periodText(notice.period, notice.today),
  ];
  if (notice.swappedWith?.length)
    parts.push(`intercambiado con ${notice.swappedWith.join(' y ')}`);
  return `${parts.join(', ')}.`;
}

function withPatients(patients: number): string {
  if (patients === 0) return '(sin pacientes en ese plazo)';
  return patients === 1 ? 'con su 1 paciente' : `con sus ${patients} pacientes`;
}

function periodText(period: MovePeriod, today: string): string {
  if (period === 'usual') return 'de forma definitiva';
  if (period.to !== period.from) return `hasta el ${dayAndMonth(period.to)}`;
  return period.from === today
    ? 'solo hoy'
    : `solo el ${dayAndMonth(period.from)}`;
}
