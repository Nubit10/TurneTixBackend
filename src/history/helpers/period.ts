/**
 * Cuánto se puede pedir de una vez al Historial y a los Reportes (SPEC-27).
 * Portado de `lib/turnos/rango-historico.ts` y `acotarPeriodoDelHistorial`.
 *
 * Sin tope, una pantalla abierta sin filtro (o una petición a mano) cargaba
 * meses de turnos en memoria. Un rango no pasa de un trimestre y la respuesta
 * tiene techo de filas.
 */
import { BadRequestException } from '@nestjs/common';
import { addDays, isValidDate } from '../../appointments/helpers/local-time';

/** Un trimestre: cubre los informes mensuales y trimestrales. */
export const MAX_DAYS = 92;

/** Techo de filas por respuesta; si hay más, `truncated`. */
export const MAX_ROWS = 10_000;

/** Techo de registros leídos de la base por periodo (un trimestre lleno). */
export const MAX_READ = 40_000;

export const INVALID_DATE = 'La fecha no es válida. Usa el formato AAAA-MM-DD.';
export const FROM_AFTER_TO =
  'La fecha inicial no puede ser posterior a la final.';
export const TOO_MANY_DAYS = `El rango máximo es de ${MAX_DAYS} días. Consulta por partes.`;

export interface Period {
  from: string;
  to: string;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** Días del rango, ambos incluidos, sin recorrerlo (el pedido puede ser de años). */
export function daysIn(from: string, to: string): number {
  return (
    Math.round(
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
        ONE_DAY_MS,
    ) + 1
  );
}

/**
 * El periodo que de verdad se consulta. Sin fechas, `empty` (el Historial:
 * ayer; los Reportes: hoy). Con una sola punta: hasta hoy, o desde 91 días
 * antes de `to`.
 */
export function boundPeriod(
  asked: { from?: string; to?: string },
  today: string,
  empty: 'today' | 'yesterday',
): Period {
  for (const date of [asked.from, asked.to])
    if (date !== undefined && !isValidDate(date))
      throw new BadRequestException(INVALID_DATE);

  if (!asked.from && !asked.to) {
    const day = empty === 'today' ? today : addDays(today, -1);
    return { from: day, to: day };
  }
  const to = asked.to ?? today;
  const from = asked.from ?? addDays(to, 1 - MAX_DAYS);
  if (from > to) throw new BadRequestException(FROM_AFTER_TO);
  if (daysIn(from, to) > MAX_DAYS) throw new BadRequestException(TOO_MANY_DAYS);
  return { from, to };
}
