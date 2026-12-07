/**
 * El documento del paciente, escrito siempre igual (`lib/turnos/documento.ts`).
 *
 * Fuera puntos, espacios, guiones y demás separadores, y el tipo cuando va
 * delante como palabra aparte ("CC 1067890123", "C.C. 1.067.890.123"). Las
 * letras del número no se tocan: un pasaporte "AB123456" sigue igual, y por eso
 * un tipo pegado al número ("CC1067890123") tampoco se quita.
 */
const DOCUMENT_TYPES = new Set([
  'CC',
  'CE',
  'CD',
  'CN',
  'TI',
  'RC',
  'PA',
  'PE',
  'PT',
  'SC',
  'AS',
  'MS',
  'DE',
  'SI',
]);

const TYPE_IN_FRONT = /^([A-Z])\.?([A-Z])(?:\.?[\s:#-]+|\.)(?=[0-9A-Z])/;

export function normalizeDocument(document: string): string {
  return withoutTypeInFront(document.trim().toUpperCase()).replace(
    /[^0-9A-Z]/g,
    '',
  );
}

function withoutTypeInFront(written: string): string {
  const type = TYPE_IN_FRONT.exec(written);
  return type && DOCUMENT_TYPES.has(type[1] + type[2])
    ? written.slice(type[0].length)
    : written;
}
