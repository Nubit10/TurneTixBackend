/** Si el error de PostgreSQL es una violación de unicidad (23505) del índice dado. */
export function isUniqueViolation(
  error: unknown,
  constraint?: string,
): boolean {
  const dbError = error as { code?: string; constraint?: string } | null;
  if (dbError?.code !== '23505') return false;
  return constraint === undefined || dbError.constraint === constraint;
}
