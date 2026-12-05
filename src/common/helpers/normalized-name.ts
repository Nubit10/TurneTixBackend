/**
 * Clave para comparar nombres como los lee una persona: sin distinguir
 * mayúsculas ni espacios en los extremos ("Odontología" = " ODONTOLOGÍA ").
 * Se guarda en una columna aparte con índice único por negocio, para que la
 * base lo defienda también cuando dos administradores guardan a la vez.
 */
export const normalizedName = (name: string): string =>
  name.trim().toLocaleLowerCase('es');
