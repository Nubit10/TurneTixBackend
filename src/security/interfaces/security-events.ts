/**
 * Tipos de evento del registro de actividad, en un solo sitio. Portado de
 * `lib/seguridad/eventos.ts` del monolito con el MISMO texto: el tipo se guarda
 * tal cual en `security_events.type`, y renombrarlo dejaría los registros
 * viejos apuntando a un nombre que ya no existe.
 *
 * Conviven dos formas a propósito: la mayoría en MAYÚSCULA_SNAKE y tres
 * antiguas en minúscula con puntos. Los eventos NUEVOS van en MAYÚSCULA_SNAKE.
 * Nunca se escribe un tipo como cadena suelta: un error de tecleo crearía un
 * tipo nuevo que ningún filtro encuentra.
 */
export const EVENTS = {
  INICIO_SESION: 'INICIO_SESION',

  USUARIO_CREADO: 'USUARIO_CREADO',
  USUARIO_ACTUALIZADO: 'USUARIO_ACTUALIZADO',
  /** Cambió el nombre de entrada: lleva el anterior y el nuevo. */
  USUARIO_RENOMBRADO: 'USUARIO_RENOMBRADO',
  /** Se apunta QUE cambió, nunca cuál es (ni la vieja ni la nueva ni su hash). */
  USUARIO_CONTRASENA_CAMBIADA: 'USUARIO_CONTRASENA_CAMBIADA',

  ACCESO_PROFESIONAL: 'ACCESO_PROFESIONAL',
  ACCESO_PROFESIONAL_GENERADO: 'ACCESO_PROFESIONAL_GENERADO',
  ACCESO_PROFESIONAL_REVOCADO: 'ACCESO_PROFESIONAL_REVOCADO',
  ACCESO_PROFESIONAL_CONSULTADO: 'ACCESO_PROFESIONAL_CONSULTADO',

  // --- Entrada de los médicos con PIN (módulo 7). Nunca se apunta el PIN. ---
  ACCESO_POR_PIN: 'ACCESO_POR_PIN',
  PIN_ASIGNADO: 'PIN_ASIGNADO',
  PIN_ESCRITO: 'PIN_ESCRITO',
  PIN_ACTIVADO: 'PIN_ACTIVADO',
  PIN_DESACTIVADO: 'PIN_DESACTIVADO',
  PIN_ELIMINADO: 'PIN_ELIMINADO',
  PIN_CONSULTADO: 'PIN_CONSULTADO',
  PIN_FRENO_GLOBAL: 'PIN_FRENO_GLOBAL',
  PIN_EQUIPO_BLOQUEADO: 'PIN_EQUIPO_BLOQUEADO',
  PIN_EQUIPO_DESBLOQUEADO: 'PIN_EQUIPO_DESBLOQUEADO',
  SESION_MEDICO_INACTIVA: 'SESION_MEDICO_INACTIVA',

  CITA_CREADA: 'CITA_CREADA',
  CITA_CANCELADA: 'CITA_CANCELADA',
  CITA_REPROGRAMADA: 'CITA_REPROGRAMADA',
  CITA_REASIGNADA: 'CITA_REASIGNADA',
  CONSULTORIO_TEMPORAL_ASIGNADO: 'CONSULTORIO_TEMPORAL_ASIGNADO',
  CONSULTORIO_TEMPORAL_CANCELADO: 'CONSULTORIO_TEMPORAL_CANCELADO',
  LLEGADA_REGISTRADA: 'LLEGADA_REGISTRADA',

  TURNO_GENERADO: 'TURNO_GENERADO',
  TURNO_LLAMADO: 'TURNO_LLAMADO',
  TURNO_REPETIDO: 'TURNO_REPETIDO',
  TURNO_ATENDIDO: 'TURNO_ATENDIDO',
  TURNO_AUSENTE: 'TURNO_AUSENTE',
  TURNO_RETROCEDIDO: 'TURNO_RETROCEDIDO',
  TURNO_RECUPERADO: 'TURNO_RECUPERADO',
  CIERRE_SIN_REGISTRAR: 'CIERRE_SIN_REGISTRAR',

  SERVICIO_CREADO: 'SERVICIO_CREADO',
  SERVICIO_ACTUALIZADO: 'SERVICIO_ACTUALIZADO',
  SERVICIO_ELIMINADO: 'SERVICIO_ELIMINADO',
  MODULO_CREADO: 'MODULO_CREADO',
  MODULO_ACTUALIZADO: 'MODULO_ACTUALIZADO',
  CONSULTORIOS_UNIFICADOS: 'CONSULTORIOS_UNIFICADOS',
  PROFESIONAL_CREADO: 'PROFESIONAL_CREADO',
  PROFESIONAL_ACTUALIZADO: 'PROFESIONAL_ACTUALIZADO',
  PROGRAMA_CREADO: 'PROGRAMA_CREADO',
  PROGRAMA_ACTUALIZADO: 'PROGRAMA_ACTUALIZADO',
  PROGRAMA_ELIMINADO: 'PROGRAMA_ELIMINADO',
  PROFESIONAL_PROGRAMAS_CAMBIADOS: 'PROFESIONAL_PROGRAMAS_CAMBIADOS',
  ESPECIALIDAD_CREADA: 'ESPECIALIDAD_CREADA',
  ESPECIALIDAD_ACTUALIZADA: 'ESPECIALIDAD_ACTUALIZADA',
  ESPECIALIDAD_ELIMINADA: 'ESPECIALIDAD_ELIMINADA',
  PROFESIONAL_ESPECIALIDADES_CAMBIADAS: 'PROFESIONAL_ESPECIALIDADES_CAMBIADAS',

  CANAL_EN_VIVO_RECHAZADO: 'CANAL_EN_VIVO_RECHAZADO',

  // --- Televisores (módulo 9). Nunca se apunta el PIN. ---
  PANTALLA_PIN_CREADO: 'PANTALLA_PIN_CREADO',
  PANTALLA_VINCULADA: 'PANTALLA_VINCULADA',
  PANTALLA_RENOMBRADA: 'PANTALLA_RENOMBRADA',
  PANTALLA_DESVINCULADA: 'PANTALLA_DESVINCULADA',
  GRUPO_TV_CREADO: 'GRUPO_TV_CREADO',
  GRUPO_TV_ACTUALIZADO: 'GRUPO_TV_ACTUALIZADO',
  GRUPO_TV_PIN_CAMBIADO: 'GRUPO_TV_PIN_CAMBIADO',
  GRUPO_TV_PIN_GENERAL_CEDIDO: 'GRUPO_TV_PIN_GENERAL_CEDIDO',
  PANTALLA_GRUPO_CAMBIADO: 'PANTALLA_GRUPO_CAMBIADO',

  CONFIGURACION_ACTUALIZADA: 'CONFIGURACION_ACTUALIZADA',
  RED_HOSPITAL_REGISTRADA: 'RED_HOSPITAL_REGISTRADA',
  RED_HOSPITAL_QUITADA: 'RED_HOSPITAL_QUITADA',
  SIMULACION_REINICIO_DEL_DIA: 'SIMULACION_REINICIO_DEL_DIA',
  HISTORICO_CONSULTADO: 'HISTORICO_CONSULTADO',

  // --- Los tres nombres antiguos en minúscula. Ver la nota de arriba. ---
  CITAS_IMPORTADAS: 'citas.importadas',
  CITAS_DATOS_PURGADOS: 'citas.datos.purgados',
  JORNADAS_RECALCULADAS: 'profesionales.jornadas.recalculadas',
} as const;

export type SecurityEventType = (typeof EVENTS)[keyof typeof EVENTS];

/** Un apunte del registro, a falta de la fecha (la pone la base). */
export interface SecurityEventEntry {
  businessId: string | null;
  type: SecurityEventType;
  success: boolean;
  userId?: string | null;
  /** Nombre de quien lo hizo EN ESE MOMENTO (la cuenta puede renombrarse). */
  userName?: string | null;
  /** Sobre qué se actuó: la cuenta afectada, la cita, el turno. */
  identifier?: string | null;
  ip?: string | null;
  detail?: Record<string, unknown>;
}

/** Lo que aporta cada apunte de una acción; lo demás lo pone la firma. */
export type SecurityEventNote = Pick<
  SecurityEventEntry,
  'type' | 'success' | 'identifier' | 'detail'
>;

/** Quién hizo la acción, desde dónde y en qué negocio. */
export type SecurityEventSignature = Pick<
  SecurityEventEntry,
  'businessId' | 'userId' | 'userName' | 'ip'
>;
