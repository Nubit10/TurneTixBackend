/** Estado de la cita (monolito: `EstadoCita`). */
export enum AppointmentStatus {
  /** PROGRAMADA: agendada, el paciente no ha llegado. */
  SCHEDULED = 'SCHEDULED',
  /** PRESENTADO: registró su llegada y tiene turno (módulo 6). */
  ARRIVED = 'ARRIVED',
  /** ATENDIDA. */
  ATTENDED = 'ATTENDED',
  /** CANCELADA: la fila se conserva con quién, cuándo y por qué. */
  CANCELLED = 'CANCELLED',
}

/** De dónde salió la cita (monolito: `OrigenCita`). */
export enum AppointmentOrigin {
  MANUAL = 'MANUAL',
  /** La carga diaria del reporte (SPEC-10). */
  IMPORT = 'IMPORT',
  /** Una conexión con el sistema del negocio (SPEC-32). */
  INTEGRATION = 'INTEGRATION',
}
