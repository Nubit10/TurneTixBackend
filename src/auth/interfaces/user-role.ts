export enum UserRole {
  /** Dueño de la plataforma: administra negocios. Sin negocio. */
  SUPER_ADMIN = 'SUPER_ADMIN',
  /** Administrador del negocio: ve todo dentro de su negocio. */
  ADMIN = 'ADMIN',
  /** Admisiones / mostrador: solo sus secciones. */
  OPERATOR = 'OPERATOR',
}
