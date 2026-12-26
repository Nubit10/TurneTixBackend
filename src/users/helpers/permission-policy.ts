/**
 * Quién puede hacerle qué a la cuenta de quién. Portado de
 * `lib/usuarios/politica-permisos.ts` del monolito: funciones PURAS, sin base
 * ni petición, para poder probar cada camino de escalada por separado.
 *
 * Principio: un administrador puede todo dentro de su negocio; cualquier otro
 * (una admisionista con la sección Usuarios) solo actúa sobre cuentas que no
 * alcanzan más lejos que la suya, y nunca reparte acceso que no tiene.
 */
import {
  isActionKey,
  PORTER_SECTIONS,
  sectionsOfRole,
} from '../../auth/interfaces/sections';
import { UserRole } from '../../auth/interfaces/user-role';

export interface Actor {
  id: string;
  role: UserRole;
  /** null = las de su rol. */
  sections: string[] | null;
}

export interface TargetAccount {
  id: string;
  role: UserRole;
  sections: string[] | null;
  isActive: boolean;
}

/** Lo que la petición quiere cambiar. Lo que no venga, no se toca. */
export interface RequestedChange {
  role?: UserRole;
  sections?: string[] | null;
  password?: string;
  isActive?: boolean;
  /** SPEC-54: al cambiar la contraseña propia, si la actual que escribió es la suya. */
  currentPassword?: 'missing' | 'wrong' | 'ok';
}

export interface Rejection {
  reason: string;
  status: 400 | 403;
  code?: string;
}

/** Las secciones a las que ALCANZA una cuenta. null no es "ninguna": es "las de su rol". */
export function scopeOf(
  role: UserRole,
  sections: string[] | null | undefined,
): Set<string> {
  if (sections && sections.length > 0) return new Set(sections);
  return new Set(sectionsOfRole(role).map((s) => s.key));
}

function fitsIn(sections: Set<string>, actorScope: Set<string>): boolean {
  for (const s of sections) if (!actorScope.has(s)) return false;
  return true;
}

export const PORTER_ONLY_REGISTERS =
  'El portero por ahora solo puede registrar personas.';

/** Que una admisionista quede con al menos una pantalla (las llaves de acción no cuentan). */
function checkHasSomewhereToGo(
  role: UserRole,
  sections: string[] | null | undefined,
): Rejection | null {
  if (role === UserRole.ADMIN) return null;
  // SPEC-36 (D1): el portero, solo lo de `PORTER_SECTIONS`.
  if (role === UserRole.PORTER) {
    if (sections && sections.some((key) => !PORTER_SECTIONS.includes(key)))
      return { reason: PORTER_ONLY_REGISTERS, status: 400 };
    return null;
  }
  if (sections && !sections.some((key) => !isActionKey(key))) {
    return {
      reason: 'Selecciona al menos una sección para la admisionista.',
      status: 400,
    };
  }
  return null;
}

/** Si el cambio le quita a la cuenta el rol de administrador (o la apaga). */
const takesAdminAway = (change: RequestedChange) =>
  change.isActive === false ||
  (change.role !== undefined && change.role !== UserRole.ADMIN);

/** Las llaves de acción solo las da o quita el rol ADMIN. */
function checkActionKeys(
  before: string[] | null | undefined,
  after: string[] | null | undefined,
): Rejection | null {
  const keys = (list: string[] | null | undefined) =>
    (list ?? []).filter(isActionKey).sort().join('|');
  if (after === undefined || keys(before) === keys(after)) return null;
  return {
    reason: 'Solo un administrador puede dar o quitar los permisos especiales.',
    status: 403,
  };
}

/** Las sedes a las que llega una cuenta (SPEC-65). */
export interface AccountReach {
  id: string;
  /** Todas las de ese cliente, también las futuras. */
  organizationId: string | null;
  siteIds: string[];
}

/**
 * SPEC-65: nadie cambia una cuenta que llega más lejos que la suya. El
 * administrador de una sede tomaría las demás poniéndole otra contraseña a
 * quien lleva varias.
 */
export function checkReach(
  actor: AccountReach,
  target: AccountReach,
): Rejection | null {
  if (target.id === actor.id) return null;
  const reaches = target.organizationId
    ? actor.organizationId === target.organizationId
    : target.siteIds.length <= 1 ||
      !!actor.organizationId ||
      target.siteIds.every((id) => actor.siteIds.includes(id));
  if (reaches) return null;
  return {
    reason:
      'Esta persona administra más sedes que tú: solo Turnetix puede cambiar su cuenta.',
    status: 403,
  };
}

/** Si el actor puede CREAR esa cuenta. */
export function checkCreate(
  actor: Actor,
  change: RequestedChange,
): Rejection | null {
  const role = change.role ?? UserRole.ADMISSIONS;

  const noSections = checkHasSomewhereToGo(role, change.sections);
  if (noSections) return noSections;

  if (actor.role === UserRole.ADMIN) return null;

  if (role === UserRole.ADMIN) {
    return {
      reason: 'Solo un administrador puede crear otro administrador.',
      status: 403,
    };
  }

  const keys = checkActionKeys(null, change.sections);
  if (keys) return keys;

  if (
    !fitsIn(scopeOf(role, change.sections), scopeOf(actor.role, actor.sections))
  ) {
    return {
      reason: 'No puedes dar acceso a secciones que tú no tienes.',
      status: 403,
    };
  }
  return null;
}

/** Si el actor puede CAMBIAR esa cuenta. `target` es la cuenta como está ahora. */
export function checkUpdate(
  actor: Actor,
  target: TargetAccount,
  change: RequestedChange,
): Rejection | null {
  const isSelf = target.id === actor.id;

  if (
    isSelf &&
    (change.isActive === false ||
      (target.role === UserRole.ADMIN && takesAdminAway(change)))
  ) {
    return {
      reason: 'No puedes quitarte a ti mismo el acceso de administrador.',
      status: 400,
    };
  }

  // SPEC-54: una sesión que quedó abierta no basta para quedarse con la cuenta.
  if (
    isSelf &&
    change.password !== undefined &&
    change.currentPassword !== 'ok'
  ) {
    return {
      reason:
        change.currentPassword === 'wrong'
          ? 'La contraseña actual no es correcta.'
          : 'Para cambiar tu propia contraseña, escribe también la actual.',
      status: 400,
    };
  }

  const resultingRole = change.role ?? target.role;
  const resultingSections =
    change.sections !== undefined ? change.sections : target.sections;
  const noSections = checkHasSomewhereToGo(resultingRole, resultingSections);
  if (noSections) return noSections;

  if (actor.role === UserRole.ADMIN) return null;

  if (change.role === UserRole.ADMIN) {
    return {
      reason: 'Solo un administrador puede asignar el rol de administrador.',
      status: 403,
    };
  }

  if (isSelf && (change.sections !== undefined || change.role !== undefined)) {
    return {
      reason: 'No puedes cambiar tu propio rol ni tus propios permisos.',
      status: 403,
    };
  }

  const keys = checkActionKeys(target.sections, change.sections);
  if (keys) return keys;

  if (target.role === UserRole.ADMIN) {
    return {
      reason:
        'Solo un administrador puede modificar la cuenta de otro administrador.',
      status: 403,
    };
  }

  const actorScope = scopeOf(actor.role, actor.sections);

  if (!isSelf && !fitsIn(scopeOf(target.role, target.sections), actorScope)) {
    return {
      reason: 'No puedes modificar una cuenta con más accesos que la tuya.',
      status: 403,
    };
  }

  if (
    change.sections !== undefined &&
    !fitsIn(scopeOf(resultingRole, change.sections), actorScope)
  ) {
    return {
      reason: 'No puedes dar acceso a secciones que tú no tienes.',
      status: 403,
    };
  }
  return null;
}

/**
 * Si el cambio deja alguna de sus sedes sin administrador activo (SPEC-65,
 * regla 12). `onlyTheirs`: las sedes que nadie más administra.
 */
export function checkKeepsAnAdmin(
  target: TargetAccount,
  change: RequestedChange,
  onlyTheirs: string[],
): Rejection | null {
  if (
    target.role !== UserRole.ADMIN ||
    !target.isActive ||
    !takesAdminAway(change) ||
    !onlyTheirs.length
  )
    return null;
  return {
    reason: `Es el último administrador activo de ${onlyTheirs.join(', ')}: nombra otro antes de quitarle el acceso.`,
    status: 400,
    code: 'site_without_admin',
  };
}
