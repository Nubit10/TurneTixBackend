import { UserRole } from './user-role';

/**
 * Catálogo de secciones y llaves de acción. Portado de
 * `lib/permissions/rutas.ts` del monolito: mismas secciones vigentes, con
 * llaves estables en inglés en vez de hrefs. Las retiradas allá (histórico,
 * estadísticas, ventanilla) y las fuera de la migración (simulación) no están:
 * sin estar aquí, nadie las puede ver. Reportes e historial, SPEC-27.
 */
export interface Section {
  key: string;
  label: string;
  group: string;
  /** Rol al que pertenece por defecto. */
  role: UserRole.ADMIN | UserRole.OPERATOR;
  /** Solo el rol ADMIN, aunque a un operador se le haya marcado. No se reparte. */
  adminOnly?: boolean;
  /** Llave de acción, no pantalla. El ADMIN la tiene siempre. */
  isAction?: boolean;
  description?: string;
}

export const SECTION_CHANGE_PROFESSIONAL = 'action:change-professional';
export const SECTION_MANAGE_PINS = 'action:manage-pins';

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
    label: 'Televisores',
    group: 'Sistema',
    role: UserRole.ADMIN,
    adminOnly: true,
  },
  // --- Operador ---
  {
    key: 'agenda',
    label: 'Agenda de citas',
    group: 'Atención',
    role: UserRole.OPERATOR,
  },
  {
    key: 'arrivals',
    label: 'Registro de llegada',
    group: 'Atención',
    role: UserRole.OPERATOR,
  },
  {
    key: 'open-screen',
    label: 'Abrir pantalla',
    group: 'Atención',
    role: UserRole.OPERATOR,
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
];

/** Las que se pueden asignar a una cuenta desde Usuarios. */
export const ASSIGNABLE_SECTION_KEYS = SECTIONS.filter((s) => !s.adminOnly).map(
  (s) => s.key,
);

export function isActionKey(key: string): boolean {
  return SECTIONS.some((s) => s.key === key && s.isAction === true);
}

export function sectionsOfRole(role: UserRole): Section[] {
  return SECTIONS.filter((s) => s.role === role);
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
  if (role !== UserRole.OPERATOR) return false;
  if (section.adminOnly) return false;
  if (userSections && userSections.length > 0)
    return userSections.includes(key);
  return section.role === role;
}
