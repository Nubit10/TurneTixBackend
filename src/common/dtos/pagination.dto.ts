import { Type } from 'class-transformer';
import { IsOptional, IsPositive, Min } from 'class-validator';

export class PaginationDto {
  @IsOptional()
  @IsPositive({ message: 'El límite debe ser un número positivo.' })
  @Type(() => Number)
  limit?: number;

  @IsOptional()
  @Min(0, { message: 'El desplazamiento no puede ser negativo.' })
  @Type(() => Number)
  offset?: number;
}
