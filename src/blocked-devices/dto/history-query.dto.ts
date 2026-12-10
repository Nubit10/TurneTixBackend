import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const INVALID_RANGE = 'El rango del historial no es válido.';

/** Cuántas horas atrás (1–168, def. 72) y cuántas filas (1–200, def. 100). */
export class HistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: INVALID_RANGE })
  @Min(1, { message: INVALID_RANGE })
  @Max(168, { message: INVALID_RANGE })
  hours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: INVALID_RANGE })
  @Min(1, { message: INVALID_RANGE })
  @Max(200, { message: INVALID_RANGE })
  limit?: number;
}
