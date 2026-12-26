/** Las sedes y los administradores de un cliente nuevo (SPEC-65). Función pura. */
import { comparableName } from '../../appointment-imports/helpers/report-catalog';
import { SITE_WITHOUT_ADMIN } from '../../auth/helpers/site-reach';

export interface DraftAdmin {
  username: string;
  allSites?: boolean;
  /** Posiciones de la lista de sedes. */
  sites?: number[];
}

export interface FieldProblem {
  /** Dónde está el error, para que la pantalla lleve ahí: `admins.1.username`. */
  field: string;
  message: string;
  code?: string;
}

/** El primer problema, o null. Antes de tocar la base: o se crea todo, o nada. */
export function draftProblem(
  sites: { name: string }[],
  /** El dueño tiene su cuenta y no administra ninguna sede. */
  owner: { username: string },
  admins: DraftAdmin[],
): FieldProblem | null {
  const names = new Set<string>();
  for (const [i, site] of sites.entries()) {
    const name = comparableName(site.name);
    if (names.has(name))
      return {
        field: `sites.${i}.name`,
        message: `Hay dos sedes llamadas "${site.name.trim()}". Cambia el nombre de una.`,
      };
    names.add(name);
  }

  const ownerUsername = owner.username.trim().toLowerCase();
  const usernames = new Set<string>();
  const covered = new Set<number>();
  for (const [i, admin] of admins.entries()) {
    const username = admin.username.trim().toLowerCase();
    if (username === ownerUsername)
      return {
        field: `admins.${i}.username`,
        message: `El usuario "${username}" ya es el del dueño. El administrador entra con el suyo.`,
      };
    if (usernames.has(username))
      return {
        field: `admins.${i}.username`,
        message: `El usuario "${username}" está repetido. Cada administrador entra con el suyo.`,
      };
    usernames.add(username);
    const picked = admin.sites ?? [];
    if (!!admin.allSites === picked.length > 0)
      return {
        field: `admins.${i}.sites`,
        message:
          'Indica si administra todas las sedes o cuáles, una de las dos.',
      };
    if (picked.some((n) => n >= sites.length))
      return {
        field: `admins.${i}.sites`,
        message: 'Una de las sedes elegidas no está en la lista.',
      };
    for (const n of admin.allSites ? sites.keys() : picked) covered.add(n);
  }

  const missing = sites.findIndex((_, i) => !covered.has(i));
  return missing < 0
    ? null
    : {
        field: `sites.${missing}.admin`,
        message: `Falta decir quién administra ${sites[missing].name.trim()}.`,
        code: SITE_WITHOUT_ADMIN,
      };
}
