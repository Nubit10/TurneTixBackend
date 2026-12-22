/**
 * CÓMO SE NOMBRA EL TURNO: por la persona (SPEC-39 y SPEC-42). Puro.
 *
 * No hay códigos ni números de turno: el turno se identifica con su `id`, que
 * nadie ve.
 */
import type { Ticket } from '../entities/ticket.entity';

/** Lo que toda pantalla con sesión agrega al turno: a quién se llama. */
export function ticketIdentity(ticket: Pick<Ticket, 'patientName'>) {
  return { personName: ticket.patientName?.trim() || null };
}

const PARTICLES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'da', 'do']);

const capitalized = (word: string) => {
  const lower = word.toLocaleLowerCase('es');
  return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1);
};

const wordsOf = (text: string | null | undefined) =>
  (text ?? '').trim().split(/\s+/).filter(Boolean);

/** La inicial del apellido, saltando "de", "del", "la"…: "De la Hoz" → "H.". */
function initialOf(surname: readonly string[]): string | null {
  const word = surname.find((w) => !PARTICLES.has(w.toLocaleLowerCase('es')));
  return word ? `${word.charAt(0).toLocaleUpperCase('es')}.` : null;
}

/**
 * Regla 4 (D2): lo que ve el televisor: primer nombre + inicial del primer
 * apellido ("Ana P."). Con el nombre aparte (admisión y ventanilla), el
 * apellido es lo que sigue en `fullName`; con solo el nombre completo de la
 * cita, la regla del nombre corto de la voz (3 palabras: 2.ª; 4 o más: 3.ª).
 * Sin nombre, null.
 */
export function publicName(
  fullName: string | null | undefined,
  firstName?: string | null,
): string | null {
  const full = wordsOf(fullName);
  const first = wordsOf(firstName);
  if (first.length) {
    const surname = full.slice(first.length);
    const initial = initialOf(surname);
    return initial
      ? `${capitalized(first[0])} ${initial}`
      : capitalized(first[0]);
  }
  if (!full.length) return null;
  if (full.length === 1) return capitalized(full[0]);
  const surnameAt = full.length <= 3 ? 1 : 2;
  const initial = initialOf(full.slice(surnameAt));
  return initial ? `${capitalized(full[0])} ${initial}` : capitalized(full[0]);
}

/**
 * SPEC-42: cómo se nombra a alguien en un mensaje: por su nombre, nunca por un
 * código ni un número. Sin nombre (turnos viejos), "este paciente".
 */
export function patientRef(ticket: { patientName?: string | null }): string {
  return ticket.patientName?.trim() || 'este paciente';
}

/** Lo mismo al empezar la frase. */
export function patientRefStart(ticket: {
  patientName?: string | null;
}): string {
  const ref = patientRef(ticket);
  return ref.charAt(0).toLocaleUpperCase('es') + ref.slice(1);
}
