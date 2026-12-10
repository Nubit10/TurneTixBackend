/** Estado del turno (monolito: `EstadoTurno`). */
export enum TicketStatus {
  /** EN_ESPERA: en la sala, en la fila de su médico. */
  WAITING = 'WAITING',
  /** LLAMADO (SPEC-14). */
  CALLED = 'CALLED',
  /** EN_ATENCION (SPEC-14). */
  IN_SERVICE = 'IN_SERVICE',
  /** ATENDIDO (SPEC-14/15). */
  ATTENDED = 'ATTENDED',
  /** AUSENTE: no se presentó al llamado (SPEC-14). */
  ABSENT = 'ABSENT',
  /** CANCELADO. */
  CANCELLED = 'CANCELLED',
}

/** Los que siguen "en la sala": esperan, los llamaron o los atienden. */
export const IN_ROOM: TicketStatus[] = [
  TicketStatus.WAITING,
  TicketStatus.CALLED,
  TicketStatus.IN_SERVICE,
];
