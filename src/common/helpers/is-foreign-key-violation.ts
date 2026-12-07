/** Si el error de PostgreSQL es una violación de llave foránea (23503) de la llave dada. */
export function isForeignKeyViolation(
  error: unknown,
  constraint?: string,
): boolean {
  const dbError = error as { code?: string; constraint?: string } | null;
  if (dbError?.code !== '23503') return false;
  return constraint === undefined || dbError.constraint === constraint;
}
