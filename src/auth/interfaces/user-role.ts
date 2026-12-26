export enum UserRole {
  /** Dueño de la plataforma: administra negocios. Sin negocio. */
  SUPER_ADMIN = 'SUPER_ADMIN',
  /**
   * El dueño de la institución (SPEC-65, regla 25). NO administra ninguna sede:
   * solo ve su plan y, más adelante, sus métricas. Lo crea Turnetix.
   */
  OWNER = 'OWNER',
  /** Administrador del negocio: ve todo dentro de su negocio. */
  ADMIN = 'ADMIN',
  /**
   * Admisionista (SPEC-36; antes Operador): llama desde su ventanilla
   * de admisión y, si se le deja, registra. Solo sus secciones.
   */
  ADMISSIONS = 'ADMISSIONS',
  /** Portero (SPEC-36): por ahora solo registra personas. */
  PORTER = 'PORTER',
}

/** Los roles de un negocio (los que se crean desde Usuarios). */
export const BUSINESS_ROLES = [
  UserRole.ADMIN,
  UserRole.ADMISSIONS,
  UserRole.PORTER,
] as const;

export type BusinessRole = (typeof BUSINESS_ROLES)[number];

/** Las cuentas de un cliente que se manejan desde el panel de Turnetix. */
export const CLIENT_ROLES = [UserRole.OWNER, ...BUSINESS_ROLES] as const;

export type ClientRole = (typeof CLIENT_ROLES)[number];

/** Admisionista y portero: operan en una sala (SPEC-36). */
export const ROOM_ROLES: readonly UserRole[] = [
  UserRole.ADMISSIONS,
  UserRole.PORTER,
];

/** Lo que se muestra de cada rol (SPEC-36, `GET /users/roles`). */
export const ROLE_INFO: Record<
  BusinessRole,
  { label: string; description: string }
> = {
  [UserRole.ADMIN]: {
    label: 'Administrador',
    description: 'Ve y configura todo el negocio.',
  },
  [UserRole.ADMISSIONS]: {
    label: 'Admisionista',
    description:
      'Llama a las personas desde su ventanilla y las envía al consultorio. Puede también registrar si no hay portero.',
  },
  [UserRole.PORTER]: {
    label: 'Portero',
    description:
      'Registra a las personas que llegan (nombre y apellido) y elige a qué sala va cada una.',
  },
};
