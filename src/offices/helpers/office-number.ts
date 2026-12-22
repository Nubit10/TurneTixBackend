/**
 * EL NÚMERO DEL CONSULTORIO. Portado de `lib/turnos/nombre-consultorio.ts`.
 *
 * El reporte del hospital no escribe siempre igual: "CONS 01", "CONSL 01
 * _CRONICOS", "CONSULTORIO N° 5", "PEDIATRIA 1". Se normaliza (sin tildes,
 * mayúsculas, `_ . - # °` a espacios), se descartan ordinales y pisos ("2DO",
 * "1ER PISO", "PLANTA 1", "2°") y se toma el ÚNICO grupo de dígitos. Si es el
 * "CONS N" de siempre, manda ese número ("CONS 01 SALA 2" → 1). Sin dígitos o
 * con dos números distintos ("SALA 1 CAMA 2") no hay número: lo pone el
 * administrador a mano (`Office.number`).
 */
const CLASSIC = /^\s*CONS(?:ULTORIO)?\.?\s*(?:SIM\s*)?0*(\d+)\s*[-–]?\s*(.*)$/i;
const ORDINAL =
  /\d+\s*(?:°|º|ER|RO|RA|DO|DA|TO|TA|MO|MA|NO|NA|VO|VA)(?![A-Z0-9])|\b(?:PISO|PLANTA)\s*\d+/g;

/** Mayúsculas y sin tildes, para comparar palabras. */
export function normalizeWords(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleUpperCase('es');
}

const positive = (n: number) => (n > 0 ? n : null);

export function numberFromName(name: string): number | null {
  const withoutOrdinals = normalizeWords(name).replace(ORDINAL, ' ');
  const classic = CLASSIC.exec(withoutOrdinals);
  if (classic) return positive(Number(classic[1]));
  const numbers = new Set(
    (withoutOrdinals.replace(/[_.\-#°º–]/g, ' ').match(/\d+/g) ?? []).map(
      Number,
    ),
  );
  if (numbers.size !== 1) return null;
  const [only] = numbers;
  return positive(only);
}

/** El que se muestra: el puesto a mano manda siempre; si no, el del nombre. */
export function effectiveNumber(office: {
  name: string;
  number?: number | null;
}): number | null {
  return office.number ?? numberFromName(office.name);
}

interface ShownOffice {
  name: string;
  number?: number | null;
  screenName?: string | null;
}

/**
 * SPEC-43: lo que ve y oye el PACIENTE. Con nombre en pantalla, ese y ningún
 * número. El personal y la carga de la agenda usan `name` y `effectiveNumber`.
 */
export function officeOnScreen(office: ShownOffice): {
  name: string;
  number: number | null;
} {
  return office.screenName
    ? { name: office.screenName, number: null }
    : { name: office.name, number: effectiveNumber(office) };
}

/** El rótulo: "Consultorio N"; sin número, el nombre (el de pantalla si tiene). */
export function officeLabel(office: ShownOffice): string {
  const { name, number } = officeOnScreen(office);
  return number === null ? name : `Consultorio ${number}`;
}
