/** Permisos de una conexión (SPEC-32). */
export const SCOPES = [
  'appointments:read',
  'appointments:write',
  'arrivals:write',
  'walk-in:write',
  'catalog:read',
  'catalog:write',
  'tickets:read',
  'events:read',
] as const;
export type Scope = (typeof SCOPES)[number];

export const SCOPE_DESCRIPTIONS: Record<Scope, string> = {
  'appointments:read': 'Leer citas.',
  'appointments:write':
    'Crear, actualizar, mover y cancelar citas; reemplazar la agenda de un día.',
  'arrivals:write': 'Registrar la llegada del paciente (crea su turno).',
  'walk-in:write': 'Sacar turnos por orden de llegada (sin cita).',
  'catalog:read':
    'Leer servicios, profesionales y consultorios con sus claves externas.',
  'catalog:write':
    'Crear y actualizar servicios, profesionales y consultorios por clave externa (nunca borrar).',
  'tickets:read': 'Leer los turnos del día y su estado.',
  'events:read': 'Recibir eventos (webhook, WebSocket y consulta).',
};

export const isScope = (value: unknown): value is Scope =>
  typeof value === 'string' && (SCOPES as readonly string[]).includes(value);
