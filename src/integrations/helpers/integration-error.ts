import { HttpException } from '@nestjs/common';

/**
 * Error de la API de integración: `code` estable en inglés (para programar),
 * `message` en español (para personas) y, si aplica, el campo.
 */
export class IntegrationError extends HttpException {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly field?: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(
      { statusCode, code, message, ...(field ? { field } : {}), ...extra },
      statusCode,
    );
  }
}

export interface ErrorBody {
  statusCode: number;
  code: string;
  message: string;
  field?: string;
}

/** Códigos estables con su estado HTTP y descripción (van al manifiesto). */
export const ERROR_CODES: Record<
  string,
  { status: number; description: string }
> = {
  invalid_api_key: {
    status: 401,
    description: 'La llave no existe, está mal escrita o fue rotada.',
  },
  integration_disabled: {
    status: 401,
    description: 'La conexión está apagada en el panel.',
  },
  invalid_signature: {
    status: 401,
    description:
      'La firma del webhook entrante no coincide o está vencida (más de 5 minutos).',
  },
  missing_scope: {
    status: 403,
    description: 'La conexión no tiene el permiso que pide la acción.',
  },
  validation_failed: {
    status: 400,
    description: 'El cuerpo no tiene la forma esperada; `field` dice cuál.',
  },
  unknown_command: {
    status: 400,
    description: 'El `type` del sobre no es un comando conocido.',
  },
  professional_not_found: {
    status: 404,
    description: 'No hay profesional con esa clave externa (o id).',
  },
  professional_inactive: {
    status: 400,
    description: 'El profesional está inactivo.',
  },
  service_not_found: {
    status: 404,
    description: 'No hay servicio con esa clave externa (o id).',
  },
  office_not_found: {
    status: 404,
    description: 'No hay consultorio con esa clave externa.',
  },
  appointment_not_found: {
    status: 404,
    description: 'No hay cita con ese externalId.',
  },
  appointment_in_progress: {
    status: 409,
    description:
      'La cita ya tiene turno: no se puede cambiar su hora ni su profesional.',
  },
  duplicate_appointment: {
    status: 409,
    description:
      'El paciente ya tiene otra cita con ese profesional a esa hora.',
  },
  business_rule: {
    status: 400,
    description: 'Una regla del negocio lo impide; `message` dice cuál.',
  },
  idempotency_conflict: {
    status: 409,
    description: 'Se repitió un id/Idempotency-Key con otro contenido.',
  },
  cursor_expired: {
    status: 410,
    description: 'El evento del cursor ya no existe (se guardan 7 días).',
  },
  rate_limited: {
    status: 429,
    description: 'Más de 600 peticiones por minuto. Mira `Retry-After`.',
  },
  too_many_items: {
    status: 400,
    description: 'Más de 500 elementos en un lote.',
  },
  internal_error: {
    status: 500,
    description: 'Falla de DigiTurno. Reintenta con el mismo id.',
  },
};

export const fail = (
  code: keyof typeof ERROR_CODES,
  message: string,
  field?: string,
) => new IntegrationError(ERROR_CODES[code].status, code, message, field);
