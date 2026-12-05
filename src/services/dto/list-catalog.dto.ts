import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';

/** `?all=true` incluye los inactivos (solo para quien administra el catálogo). */
export class ListCatalogDto {
  @ApiPropertyOptional({ description: 'Incluye inactivos.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  all?: boolean;
}
