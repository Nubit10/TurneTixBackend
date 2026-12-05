/** Ninguna sesión del personal pasa de una jornada (monolito: `sesion-personal`). */
export const SESSION_MAX_MS = 12 * 60 * 60 * 1000;

/** Convierte "90", "30m", "2h", "1d" a milisegundos. */
export function parseDurationMs(
  value: string | undefined,
  fallbackMs: number,
): number {
  if (!value) return fallbackMs;
  const match = /^(\d+)\s*([smhd]?)$/.exec(value.trim());
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const unit = { '': 1000, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[
    match[2]
  ];
  return amount * (unit ?? 1000);
}
