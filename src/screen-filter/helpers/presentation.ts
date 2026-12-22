/**
 * QUÉ MUESTRA UN TELEVISOR EN LA COLUMNA "SERVICIO" (SPEC-30; SPEC-21, regla 14;
 * monolito: `lib/pantallas/grupos/presentacion.ts`). Puro.
 *
 * Tres niveles, gana el más específico: la columna general de Ajustes
 * (SPEC-19) → `show` del televisor → `showByOffice`. Vacía = la general (null).
 * Solo cambia lo que se VE en esa columna; lo demás de Ajustes no se toca.
 */
import {
  type BoardColumn,
  MAX_OFFICE_EXCEPTIONS,
  OFFICE_SHOWS,
  type OfficeShow,
  SERVICE_SHOWS,
  type ServiceShow,
} from '../../board/helpers/board-columns';

export interface Presentation {
  show?: ServiceShow;
  showByOffice?: Record<string, OfficeShow>;
}

const isOneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);

/** Sin `show` ni excepciones no hay presentación: el televisor usa la general. */
export function cleanPresentation(
  p: Presentation | null | undefined,
): Presentation | null {
  if (!p) return null;
  const exceptions =
    p.showByOffice && Object.keys(p.showByOffice).length
      ? { ...p.showByOffice }
      : undefined;
  if (!p.show && !exceptions) return null;
  return {
    ...(p.show ? { show: p.show } : {}),
    ...(exceptions ? { showByOffice: exceptions } : {}),
  };
}

/** Por qué no se puede guardar, o null. `offices`: los consultorios del negocio. */
export function presentationProblem(
  p: Presentation,
  offices: ReadonlySet<string>,
): string | null {
  if (p.show !== undefined && !isOneOf(SERVICE_SHOWS, p.show))
    return 'Esa opción del servicio no existe.';
  const entries = Object.entries(p.showByOffice ?? {});
  if (entries.length > MAX_OFFICE_EXCEPTIONS)
    return `Como mucho ${MAX_OFFICE_EXCEPTIONS} consultorios con su propia elección.`;
  if (entries.some(([, v]) => !isOneOf(OFFICE_SHOWS, v)))
    return 'Esa opción del servicio no existe.';
  if (entries.some(([id]) => !offices.has(id)))
    return 'Uno de los consultorios elegidos no existe. Recarga la página.';
  return null;
}

/** Lo guardado, validado al LEERLO: lo que no sirve se descarta. */
export function storedPresentation(value: unknown): Presentation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const show = isOneOf(SERVICE_SHOWS, raw.show) ? raw.show : undefined;
  const byOffice =
    raw.showByOffice &&
    typeof raw.showByOffice === 'object' &&
    !Array.isArray(raw.showByOffice)
      ? Object.fromEntries(
          Object.entries(raw.showByOffice as Record<string, unknown>)
            .filter((e): e is [string, OfficeShow] =>
              isOneOf(OFFICE_SHOWS, e[1]),
            )
            .slice(0, MAX_OFFICE_EXCEPTIONS),
        )
      : undefined;
  return cleanPresentation({ show, showByOffice: byOffice });
}

/** Las columnas del televisor: las generales con la columna Servicio del televisor. */
export function columnsWithPresentation(
  columns: readonly BoardColumn[],
  p: Presentation | null,
): BoardColumn[] {
  if (!p) return [...columns];
  return columns.map((c) => {
    if (c.field !== 'service') return c;
    const { show: _show, showByOffice: _byOffice, ...rest } = c;
    void _show;
    void _byOffice;
    return {
      ...rest,
      ...(p.show ? { show: p.show } : {}),
      ...(p.showByOffice ? { showByOffice: { ...p.showByOffice } } : {}),
    };
  });
}

/** El rótulo de la columna Servicio con esa elección (como `buildPhoto`). */
export function serviceLabel(
  show: ServiceShow | null,
  names: { plain: string; program: string | null; specialty: string | null },
): string {
  if (!show) return names.plain;
  if (show === 'program') return names.program ?? names.plain;
  if (show === 'specialty') return names.specialty ?? names.plain;
  return names.program ?? names.specialty ?? names.plain;
}
