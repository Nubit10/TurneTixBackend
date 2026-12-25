import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsPositive, Max, Min } from 'class-validator';

/** Más de esto no lo pide ninguna pantalla, y no cabe en la consulta. */
const MAX_LIMIT = 1000;
const MAX_OFFSET = 1_000_000;

export class PaginationDto {
  @IsOptional()
  @IsInt({ message: 'El límite debe ser un número entero.' })
  @IsPositive({ message: 'El límite debe ser un número positivo.' })
  @Max(MAX_LIMIT, { message: `El límite no puede pasar de ${MAX_LIMIT}.` })
  @Type(() => Number)
  limit?: number;

  @IsOptional()
  @IsInt({ message: 'El desplazamiento debe ser un número entero.' })
  @Max(MAX_OFFSET, { message: 'El desplazamiento es demasiado grande.' })
  @Min(0, { message: 'El desplazamiento no puede ser negativo.' })
  @Type(() => Number)
  offset?: number;
}
