import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { DATE_FORMAT } from '../../appointments/helpers/local-time';
import { INVALID_DATE } from '../../history/helpers/period';

export const INVALID_STATISTICS_FILTER =
  'Algún filtro no es válido. Revisa el servicio o el profesional.';

/** SPEC-29: periodo (≤ 92 días, sin fechas = hoy) y dos filtros. */
export class StatisticsQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsString({ message: INVALID_DATE })
  @Matches(DATE_FORMAT, { message: INVALID_DATE })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-09' })
  @IsOptional()
  @IsString({ message: INVALID_DATE })
  @Matches(DATE_FORMAT, { message: INVALID_DATE })
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_STATISTICS_FILTER })
  serviceId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_STATISTICS_FILTER })
  professionalId?: string;
}
