/**
 * Reglas de la ventanilla (SPEC-28; monolito: `reglas-llamado.ts`,
 * `acceso-ventanilla.ts`, `generarTurnoDeVentanilla`). Puras: se prueban solas.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { QueueMode } from '../../services/interfaces/queue-mode';

interface ServiceLike {
  id: string;
  name: string;
  queueMode: QueueMode;
  isActive: boolean;
  /** SPEC-36: Admisiones no pasa por la ventanilla. */
  isAdmissions?: boolean;
}

interface OfficeLike {
  name: string;
  serviceId: string | null;
  isActive: boolean;
}

export const ADMISSIONS_ELSEWHERE =
  'Admisiones se registra y se llama desde la pantalla de Admisiones.';

export const NOT_YOURS =
  'Ese turno no lo llamaste tú desde una ventanilla, así que no puedes cerrarlo ni repetirlo.';

export const NOBODY_WAITING = 'No hay pacientes en espera.';

/** Regla 1: solo un servicio de fila compartida y activo entrega turnos. */
export function requireIssuable(service: ServiceLike): void {
  if (service.isAdmissions) throw new BadRequestException(ADMISSIONS_ELSEWHERE);
  if (service.queueMode !== QueueMode.SHARED)
    throw new BadRequestException(
      'Este servicio atiende por cita: el turno se genera al registrar la llegada del paciente.',
    );
  if (!service.isActive)
    throw new BadRequestException(
      `El servicio ${service.name} está desactivado; no genera turnos.`,
    );
}

/** Regla 4: el servicio que se llama tiene que ser de ventanilla. */
export function requireShared(service: ServiceLike): void {
  if (service.queueMode !== QueueMode.SHARED)
    throw new BadRequestException(
      `${service.name} atiende por cita: a sus pacientes los llama su profesional desde su consultorio.`,
    );
}

/** Si esa ventanilla sirve para ese servicio: la suya o una genérica. */
export function counterFits(
  service: Pick<ServiceLike, 'id'>,
  office: Pick<OfficeLike, 'serviceId'>,
): boolean {
  return office.serviceId === null || office.serviceId === service.id;
}

/** Regla 4: servicio de ventanilla, ventanilla compatible y ambos en uso. */
export function requireCompatibleCounter(
  service: ServiceLike,
  office: OfficeLike,
): void {
  requireShared(service);
  // SPEC-38: la sala ya no marca un puesto; el puesto es del servicio Admisiones.
  if (service.isAdmissions) throw new BadRequestException(ADMISSIONS_ELSEWHERE);
  if (!counterFits(service, office))
    throw new BadRequestException(
      `${office.name} no pertenece a ${service.name}. Elige una ventanilla de ese servicio.`,
    );
  if (!service.isActive)
    throw new BadRequestException(
      `El servicio ${service.name} está desactivado.`,
    );
  if (!office.isActive)
    throw new BadRequestException(
      `El consultorio ${office.name} está desactivado.`,
    );
}

/** Regla 5: la ventanilla la tiene otra persona con un paciente adentro. */
export function occupiedMessage(
  officeName: string,
  who: string | null,
  /** El nombre o "este paciente" (ver `patientRef`). */
  patient: string,
): string {
  return `${officeName} lo está usando ${who ?? 'otro funcionario'} en este momento y atiende a ${patient}.`;
}

/** Un turno abierto de hoy en la ventanilla es ajeno si no lo llamó ESTA cuenta desde ella. */
export function isForeign(
  ticket: { professionalId: string | null; calledBy: string | null },
  userId: string,
): boolean {
  return ticket.professionalId !== null || ticket.calledBy !== userId;
}

/** Regla 7: repetir o cerrar solo el turno de ventanilla que llamó esa cuenta. */
export function requireOwnCounterTicket(
  ticket: { professionalId: string | null; calledBy: string | null },
  queueMode: QueueMode | undefined,
  userId: string,
): void {
  if (queueMode !== QueueMode.SHARED || isForeign(ticket, userId))
    throw new ForbiddenException(NOT_YOURS);
}

/** Minutos enteros entre la entrega y `now` (nunca negativos). */
export function waitingMinutes(arrivedAt: Date, now: Date): number {
  return Math.max(
    0,
    Math.floor((now.getTime() - arrivedAt.getTime()) / 60_000),
  );
}
