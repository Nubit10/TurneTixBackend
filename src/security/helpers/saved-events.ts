/**
 * QUÉ EVENTOS SE GUARDAN EN `security_events`: una lista blanca explícita.
 * Portado de `lib/seguridad/eventos-guardados.ts` del monolito.
 *
 * El hospital decidió no guardar el registro completo (no se consultaba y
 * ocupaba espacio), pero sí lo que se pregunta después: rellamados y
 * retrocesos, llamados fuera de orden de quien llegó tarde o antes de hora,
 * cambios de consultorio y la gestión del PIN. Los fallos van al log; los
 * demás éxitos no dejan nada. Añadir un tipo es añadir una línea.
 *
 * Funciones puras: se prueban solas.
 */
import { EVENTS, SecurityEventEntry } from '../interfaces/security-events';

type Detail = SecurityEventEntry['detail'];

const ALWAYS = () => true;

const isOutOfOrderCallWithTime = (detail: Detail) =>
  detail?.fueraDeOrden === true &&
  (detail.llegoTarde === true || detail.antesDeHora === true);

/** El cambio definitivo sale de Citas o de la ficha de Profesionales. */
const DEFINITIVE_ORIGINS: ReadonlySet<unknown> = new Set([
  'citas_definitivo',
  'ficha_profesionales',
]);

const isDefinitiveOfficeChange = (detail: Detail) =>
  DEFINITIVE_ORIGINS.has(detail?.origen);

const SAVE_RULES: Readonly<Record<string, (detail: Detail) => boolean>> = {
  [EVENTS.TURNO_RECUPERADO]: ALWAYS,
  [EVENTS.TURNO_RETROCEDIDO]: ALWAYS,
  [EVENTS.TURNO_LLAMADO]: isOutOfOrderCallWithTime,
  [EVENTS.CONSULTORIO_TEMPORAL_ASIGNADO]: ALWAYS,
  [EVENTS.CONSULTORIO_TEMPORAL_CANCELADO]: ALWAYS,
  [EVENTS.PROFESIONAL_ACTUALIZADO]: isDefinitiveOfficeChange,
  [EVENTS.CONSULTORIOS_UNIFICADOS]: ALWAYS,
  [EVENTS.PIN_ESCRITO]: ALWAYS,
  [EVENTS.PIN_ASIGNADO]: ALWAYS,
  [EVENTS.PIN_ACTIVADO]: ALWAYS,
  [EVENTS.PIN_DESACTIVADO]: ALWAYS,
  [EVENTS.PIN_ELIMINADO]: ALWAYS,
  // SPEC-17: el administrador levantó un bloqueo antes de tiempo.
  [EVENTS.PIN_EQUIPO_DESBLOQUEADO]: ALWAYS,
  // SPEC-27: sacar varios días de pacientes es una extracción (solo se
  // registra cuando abarca más de un día).
  [EVENTS.HISTORICO_CONSULTADO]: ALWAYS,
  // SPEC-28: quién entregó un turno de ventanilla (nace sin cita: sin esto
  // no queda nadie detrás).
  [EVENTS.TURNO_GENERADO]: (detail) => detail?.origen === 'ventanilla',
  // SPEC-36: quién registró a una persona (nace sin cita), quién la anuló,
  // quién llamó fuera del orden de llegada, y las ventanillas de las salas.
  [EVENTS.ADMISION_REGISTRADA]: ALWAYS,
  [EVENTS.ADMISION_EDITADA]: ALWAYS,
  [EVENTS.ADMISION_ANULADA]: ALWAYS,
  [EVENTS.ADMISION_LLAMADA]: (detail) => detail?.fueraDeOrden === true,
  // SPEC-41: quién la puso en la fila de un médico sin cita.
  [EVENTS.ADMISION_ENVIADA]: ALWAYS,
  [EVENTS.PUESTO_CREADO]: ALWAYS,
  [EVENTS.PUESTO_ACTUALIZADO]: ALWAYS,
  [EVENTS.PUESTO_BORRADO]: ALWAYS,
  [EVENTS.FUNCION_CREADA]: ALWAYS,
  [EVENTS.FUNCION_ACTUALIZADA]: ALWAYS,
  [EVENTS.FUNCION_BORRADA]: ALWAYS,
  // SPEC-32: quién abrió o cambió una puerta de entrada al negocio.
  [EVENTS.INTEGRACION_CREADA]: ALWAYS,
  [EVENTS.INTEGRACION_ACTUALIZADA]: ALWAYS,
  [EVENTS.INTEGRACION_BORRADA]: ALWAYS,
  [EVENTS.INTEGRACION_LLAVE_ROTADA]: ALWAYS,
  [EVENTS.INTEGRACION_SECRETO_ROTADO]: ALWAYS,
  [EVENTS.INTEGRACION_WEBHOOK_APAGADO]: ALWAYS,
  // SPEC-65: quien lleva varias sedes entró a ésta, y quién se la dio o quitó.
  [EVENTS.SEDE_ABIERTA]: ALWAYS,
  [EVENTS.USUARIO_ACTUALIZADO]: (detail) => detail?.sede !== undefined,
};

/** Solo éxitos: un intento fallido no cambió nada que haya que explicar. */
export function shouldSaveEvent(
  event: Pick<SecurityEventEntry, 'type' | 'success' | 'detail'>,
): boolean {
  if (!event.success) return false;
  const rule = SAVE_RULES[event.type];
  return rule ? rule(event.detail) : false;
}

/**
 * Claves que jamás llegan a la base, a cualquier profundidad: un
 * `{ cambio: { pinNuevo } }` es tan secreto como `{ pinNuevo }`.
 */
const FORBIDDEN_KEYS = new Set([
  'pin',
  'pinAnterior',
  'pinNuevo',
  'contrasena',
  'password',
  'token',
]);

export function detailWithoutSecrets(detail: Detail): Detail {
  return detail && withoutForbiddenKeys(detail);
}

function withoutForbiddenKeys(
  object: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(object)
      .filter(([key]) => !FORBIDDEN_KEYS.has(key))
      .map(([key, value]) => [key, withoutSecrets(value)]),
  );
}

function withoutSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecrets);
  return isPlainObject(value) ? withoutForbiddenKeys(value) : value;
}

/** Solo objetos literales: una fecha u otra instancia se guarda tal cual. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
