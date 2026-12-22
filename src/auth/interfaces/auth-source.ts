/**
 * Dónde se valida la contraseña de una cuenta (SPEC-33).
 *
 * - LOCAL: aquí, con bcrypt (como siempre).
 * - EXTERNAL: en el sistema del negocio, por su proveedor de identidad.
 *   DigiTurno nunca guarda esa contraseña; rol y secciones siguen siendo de aquí.
 */
export enum AuthSource {
  LOCAL = 'LOCAL',
  EXTERNAL = 'EXTERNAL',
}
