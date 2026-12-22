/**
 * Qué CONSULTORIOS muestra un televisor (SPEC-38). Las ventanillas de
 * admisión van aparte, con `showAdmissions` (SPEC-41).
 */
export enum ScreenShow {
  /** Los consultorios de su sala (de fábrica). */
  ROOM = 'room',
  /** Los consultorios elegidos, de cualquier sala. */
  OFFICES = 'offices',
  /** Todo el negocio. */
  ALL = 'all',
  /** Ningún consultorio: solo las ventanillas de admisión de su sala (SPEC-41). */
  NONE = 'none',
}

export const SCREEN_SHOWS = Object.values(ScreenShow);
