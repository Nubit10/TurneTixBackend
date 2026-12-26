import { UserRole } from './user-role';

/**
 * Catálogo de secciones y llaves de acción. Portado de
 * `lib/permissions/rutas.ts` del monolito: mismas secciones vigentes, con
 * llaves estables en inglés en vez de hrefs. Las retiradas allá (histórico,
 * estadísticas) y las fuera de la migración (simulación) no están: sin estar
 * aquí, nadie las puede ver. Reportes e historial, SPEC-27; ventanilla, SPEC-28.
 */
export interface Section {
  key: string;
  label: string;
  group: string;
  /** Rol al que pertenece por defecto. */
  role: UserRole.ADMIN | UserRole.ADMISSIONS | UserRole.PORTER;
  /** SPEC-36: otros roles que también la traen por defecto (además de `role`). */
  alsoRoles?: UserRole[];
  /** Solo el rol ADMIN, aunque a un operador se le haya marcado. No se reparte. */
  adminOnly?: boolean;
  /** Llave de acción, no pantalla. El ADMIN la tiene siempre. */
  isAction?: boolean;
  description?: string;
}

export const SECTION_CHANGE_PROFESSIONAL = 'action:change-professional';
export const SECTION_MANAGE_PINS = 'action:manage-pins';
/** SPEC-36 (D8): llamar a cualquiera de la fila, no solo por orden de llegada. */
export const SECTION_ADMISSIONS_FREE_ORDER = 'action:admissions-free-order';
export const ADMISSION_REGISTER_SECTION = 'admission-register';
export const ADMISSIONS_SECTION = 'admissions';

/** SPEC-36 (D1): lo que puede tener un portero. Por ahora, solo registrar. */
export const PORTER_SECTIONS: readonly string[] = [ADMISSION_REGISTER_SECTION];

export const SECTIONS: Section[] = [
  // --- Administrador (en el orden del menú del monolito) ---
  {
    key: 'tickets',
    label: 'Turnos en curso',
    group: 'Operación',
    role: UserRole.ADMIN,
  },
  {
    key: 'appointments',
    label: 'Citas',
    group: 'Operación',
    role: UserRole.ADMIN,
  },
  {
    key: 'services',
    label: 'Servicios',
    group: 'Administración',
    role: UserRole.ADMIN,
  },
  {
    key: 'offices',
    label: 'Consultorios',
    group: 'Administración',
    role: UserRole.ADMIN,
  },
  {
    key: 'professionals',
    label: 'Profesionales',
    group: 'Administración',
    role: UserRole.ADMIN,
  },
  {
    key: 'users',
    label: 'Usuarios',
    group: 'Administración',
    role: UserRole.ADMIN,
  },
  // SPEC-27: solo consulta de días anteriores.
  {
    key: 'reports',
    label: 'Reportes',
    group: 'Informes y registros',
    role: UserRole.ADMIN,
  },
  {
    key: 'history',
    label: 'Historial de turnos',
    group: 'Informes y registros',
    role: UserRole.ADMIN,
  },
  // SPEC-29: cifras agregadas, sin datos de paciente.
  {
    key: 'statistics',
    label: 'Estadísticas',
    group: 'Informes y registros',
    role: UserRole.ADMIN,
  },
  // SPEC-32: conexiones con el sistema del negocio (llaves y webhooks).
  {
    key: 'integrations',
    label: 'Integraciones',
    group: 'Administración',
    role: UserRole.ADMIN,
    adminOnly: true,
  },
  {
    key: 'professional-pins',
    label: 'PIN de médicos',
    group: 'Seguridad',
    role: UserRole.ADMIN,
  },
  {
    key: 'blocked-devices',
    label: 'Equipos bloqueados',
    group: 'Seguridad',
    role: UserRole.ADMIN,
    adminOnly: true,
  },
  {
    key: 'settings',
    label: 'Ajustes',
    group: 'Sistema',
    role: UserRole.ADMIN,
    adminOnly: true,
  },
  { key: 'display', label: 'Pantalla', group: 'Sistema', role: UserRole.ADMIN },
  {
    key: 'screens',
    label: 'Salas y televisores',
    group: 'Sistema',
    role: UserRole.ADMIN,
    adminOnly: true,
  },
  // --- Admisionista (SPEC-36; antes Operador) ---
  {
    key: 'agenda',
    label: 'Agenda de citas',
    group: 'Atención',
    role: UserRole.ADMISSIONS,
  },
  {
    key: 'arrivals',
    label: 'Registro de llegada',
    group: 'Atención',
    role: UserRole.ADMISSIONS,
  },
  // SPEC-28: ventanilla (servicios de fila compartida).
  {
    key: 'walk-in',
    label: 'Entregar turno',
    group: 'Atención',
    role: UserRole.ADMISSIONS,
  },
  {
    key: 'counter',
    label: 'Turnos por servicio',
    group: 'Atención',
    role: UserRole.ADMISSIONS,
  },
  {
    key: 'open-screen',
    label: 'Abrir pantalla',
    group: 'Atención',
    role: UserRole.ADMISSIONS,
  },
  // SPEC-36: admisiones. Registrar: el portero y, si se le deja, la
  // admisionista. Llamar: la admisionista.
  {
    key: ADMISSION_REGISTER_SECTION,
    label: 'Registrar persona',
    group: 'Admisiones',
    role: UserRole.ADMISSIONS,
    alsoRoles: [UserRole.PORTER],
    description:
      'Registra a quien llega sin cita (nombre y apellido) y lo manda a una sala.',
  },
  {
    key: ADMISSIONS_SECTION,
    label: 'Admisiones',
    group: 'Admisiones',
    role: UserRole.ADMISSIONS,
    description:
      'Llama desde su ventanilla a las personas de su sala y las envía al consultorio.',
  },
  // --- Llaves de acción ---
  {
    key: SECTION_CHANGE_PROFESSIONAL,
    label: 'Cambiar paciente de profesional',
    description: 'Puede pasar un paciente a otro profesional desde Citas.',
    group: 'Permisos especiales',
    role: UserRole.ADMIN,
    isAction: true,
  },
  {
    key: SECTION_MANAGE_PINS,
    label: 'Gestionar PIN de médicos',
    description:
      'Puede escribir, sortear, desactivar y eliminar el PIN de un médico.',
    group: 'Permisos especiales',
    role: UserRole.ADMIN,
    isAction: true,
  },
  {
    key: SECTION_ADMISSIONS_FREE_ORDER,
    label: 'Llamar en cualquier orden',
    description:
      'En Admisiones puede llamar a cualquier persona de la fila. Sin esto, llama siempre por orden de llegada.',
    group: 'Permisos especiales',
    role: UserRole.ADMIN,
    isAction: true,
  },
];

/** Las que se pueden asignar a una cuenta desde Usuarios. */
export const ASSIGNABLE_SECTION_KEYS = SECTIONS.filter((s) => !s.adminOnly).map(
  (s) => s.key,
);

export function isActionKey(key: string): boolean {
  return SECTIONS.some((s) => s.key === key && s.isAction === true);
}

export function sectionsOfRole(role: UserRole): Section[] {
  return SECTIONS.filter(
    (s) => s.role === role || (s.alsoRoles ?? []).includes(role),
  );
}

/** Si una cuenta puede entrar a una sección o usar una llave de acción. */
export function canAccessSection(
  role: UserRole,
  userSections: string[] | null | undefined,
  key: string,
): boolean {
  const section = SECTIONS.find((s) => s.key === key);
  if (!section) return false;
  if (role === UserRole.ADMIN) return true;
  if (section.adminOnly) return false;
  // SPEC-36 (D1): el portero, solo lo suyo, aunque su lista diga otra cosa.
  if (role === UserRole.PORTER) return PORTER_SECTIONS.includes(key);
  if (role !== UserRole.ADMISSIONS) return false;
  if (userSections && userSections.length > 0)
    return userSections.includes(key);
  return sectionsOfRole(role).some((s) => s.key === key);
}
