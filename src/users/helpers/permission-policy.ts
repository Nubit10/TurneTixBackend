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
import { AuthSource } from '../../auth/interfaces/auth-source';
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
  /** SPEC-33: sin valor = LOCAL. */
  authSource?: AuthSource;
}

/** Lo que la petición quiere cambiar. Lo que no venga, no se toca. */
export interface RequestedChange {
  role?: UserRole;
  sections?: string[] | null;
  password?: string;
  isActive?: boolean;
  /** SPEC-33. */
  authSource?: AuthSource;
}

export interface Rejection {
  reason: string;
  status: 400 | 403;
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

  if (isSelf && change.password !== undefined) {
    return {
      reason:
        'Tu propia contraseña se cambia desde Mi cuenta, con la contraseña actual.',
      status: 403,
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

function isActiveAdmin(account: TargetAccount): boolean {
  return account.role === UserRole.ADMIN && account.isActive;
}

/** Si el cambio deja al negocio sin ningún administrador activo. */
export function checkKeepsAnAdmin(
  target: TargetAccount,
  change: RequestedChange,
  accounts: TargetAccount[],
): Rejection | null {
  if (!isActiveAdmin(target) || !takesAdminAway(change)) return null;
  const remaining = accounts.filter(
    (a) => a.id !== target.id && isActiveAdmin(a),
  );
  if (remaining.length > 0) return null;
  return {
    reason:
      'Es el último administrador activo: nombra otro antes de quitarle el acceso.',
    status: 400,
  };
}

const isActiveLocalAdmin = (account: TargetAccount) =>
  isActiveAdmin(account) &&
  (account.authSource ?? AuthSource.LOCAL) === AuthSource.LOCAL;

export const LAST_LOCAL_ADMIN =
  'Es el último administrador que entra con contraseña de DigiTurno: deja otro así antes de cambiarlo.';

/**
 * SPEC-33, regla 1: siempre queda al menos un administrador activo que entra
 * con contraseña de DigiTurno (si el otro sistema se cae, alguien entra).
 * Va después de `checkKeepsAnAdmin`, que da el mensaje del último administrador.
 */
export function checkKeepsALocalAdmin(
  target: TargetAccount,
  change: RequestedChange,
  accounts: TargetAccount[],
): Rejection | null {
  if (!isActiveLocalAdmin(target)) return null;
  if (!takesAdminAway(change) && change.authSource !== AuthSource.EXTERNAL)
    return null;
  if (accounts.some((a) => a.id !== target.id && isActiveLocalAdmin(a)))
    return null;
  return { reason: LAST_LOCAL_ADMIN, status: 400 };
}
