/**
 * Con qué servicio y con qué médico del catálogo se queda lo que trae el
 * reporte (`servicio-del-reporte.ts` y `medico-creado-a-mano.ts`). Puro.
 */
import { DerivedService, keyOf } from './report-row';

// --- Servicio ---

export interface CatalogService {
  id: string;
  name: string;
  isActive: boolean;
  externalKey: string | null;
}

export type ServiceDecision =
  | { action: 'use'; id: string }
  /** Existe sin clave: se le pone antes de usarlo. */
  | { action: 'adopt'; id: string }
  | { action: 'create' };

/**
 * Manda la clave. Sin ella, el primero que se llame igual (sin mayúsculas,
 * tildes ni espacios) se la queda, el activo antes.
 */
export function decideService(
  service: DerivedService,
  catalog: readonly CatalogService[],
): ServiceDecision {
  const withKey = catalog.find((s) => s.externalKey === service.key);
  if (withKey) return { action: 'use', id: withKey.id };
  const [adoptable] = catalog
    .filter((s) => s.externalKey === null && keyOf(s.name) === service.key)
    .sort((a, b) => Number(b.isActive) - Number(a.isActive));
  return adoptable
    ? { action: 'adopt', id: adoptable.id }
    : { action: 'create' };
}

/**
 * El consultorio CREADO A MANO que se llama igual que en el reporte (SPEC-43,
 * regla 7), sin mirar tildes, mayúsculas ni espacios de más. El que ya tiene
 * clave vino de otra línea del reporte, y una ventanilla de admisión no es un
 * consultorio: esos no cuentan. El activo primero.
 */
export function manualOfficeNamed<
  T extends {
    name: string;
    isActive: boolean;
    externalKey: string | null;
    service?: { isAdmissions: boolean } | null;
  },
>(key: string, offices: readonly T[]): T | null {
  const same = offices.filter(
    (o) => !o.externalKey && !o.service?.isAdmissions && keyOf(o.name) === key,
  );
  return same.find((o) => o.isActive) ?? same[0] ?? null;
}

/** "X", "X (importado)", "X (importado 2)"… el primero que no choque. */
export function freeName(
  wanted: string,
  isTaken: (name: string) => boolean,
): string {
  if (!isTaken(wanted)) return wanted;
  for (let attempt = 1; attempt < 50; attempt += 1) {
    const candidate =
      attempt === 1
        ? `${wanted} (importado)`
        : `${wanted} (importado ${attempt})`;
    if (!isTaken(candidate)) return candidate;
  }
  return `${wanted} (importado ${Date.now()})`;
}

// --- Médico creado a mano ---

export interface ManualProfessional {
  id: string;
  name: string;
  isActive: boolean;
}

export type ManualMatch =
  | { type: 'equal'; professional: ManualProfessional }
  | { type: 'similar'; professional: ManualProfessional; inactive?: true }
  | null;

const TITLE = /^(?:DR|DRA|DOCTOR|DOCTORA)\b\.?\s*/;

/** "Dra. María  Gómez" → "MARIA GOMEZ". */
export function comparableName(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleUpperCase('es')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
  return clean.replace(TITLE, '').trim();
}

const wordsOf = (name: string) =>
  comparableName(name).split(' ').filter(Boolean);

/** Todas las palabras del más corto están en el otro, y son al menos dos. */
function areSimilar(a: string, b: string): boolean {
  const [short, long] = [wordsOf(a), wordsOf(b)].sort(
    (x, y) => x.length - y.length,
  );
  if (short.length < 2) return false;
  const ofLong = new Set(long);
  return short.every((word) => ofLong.has(word));
}

/** Dos manuales con el mismo nombre no se unen solos: sería adivinar. */
export function manualFor(
  reportName: string,
  manuals: readonly ManualProfessional[],
): ManualMatch {
  const wanted = comparableName(reportName);
  if (!wanted) return null;
  const equal = manuals.filter((p) => comparableName(p.name) === wanted);
  if (equal.length === 1) return { type: 'equal', professional: equal[0] };
  if (equal.length > 1) return { type: 'similar', professional: equal[0] };
  const similar = manuals.find((p) => areSimilar(p.name, reportName));
  return similar ? { type: 'similar', professional: similar } : null;
}

/**
 * Solo se une con un manual ACTIVO: unir con uno desactivado dejaría sus
 * citas ocultas. El desactivado que se llama igual se avisa como parecido.
 */
export function matchOnLoad(
  reportName: string,
  manuals: readonly ManualProfessional[],
): ManualMatch {
  const active = manualFor(
    reportName,
    manuals.filter((p) => p.isActive),
  );
  if (active?.type === 'equal') return active;
  const inactive = manualFor(
    reportName,
    manuals.filter((p) => !p.isActive),
  );
  if (inactive)
    return {
      type: 'similar',
      professional: inactive.professional,
      inactive: true,
    };
  return active;
}
