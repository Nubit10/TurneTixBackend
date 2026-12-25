/** SPEC-54: el dibujo que acompaña al lugar en el televisor. */
export type PlaceIcon = 'tooth' | 'stethoscope';

/** «Odontología», «Salud oral», «Higienista dental», «Endodoncia»… */
const DENTAL = /odont|dental|dentista|diente|salud oral|higiene oral|endodon/;

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Dos consultorios pueden llevar el mismo número en servicios distintos: el
 * diente y el fonendoscopio dicen cuál es cuál. Una ventanilla (Caja,
 * Admisiones) no lleva ninguno, porque ahí no hay consulta.
 *
 * `names`: el servicio, el consultorio y el programa y la especialidad del
 * médico; basta con que uno diga que es odontología.
 */
export function placeIcon(
  names: ReadonlyArray<string | null | undefined>,
  isCounter: boolean,
): PlaceIcon | null {
  if (isCounter) return null;
  return names.some((name) => name && DENTAL.test(plain(name)))
    ? 'tooth'
    : 'stethoscope';
}
