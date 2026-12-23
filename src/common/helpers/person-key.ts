/**
 * Con qué se reconoce a la misma persona por su nombre: sin tildes,
 * mayúsculas, signos ni espacios de más (SPEC-36 y SPEC-49).
 */
export function personKey(fullName: string): string {
  return fullName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('es')
    .replace(/[^a-zñ0-9]+/g, ' ')
    .trim();
}
