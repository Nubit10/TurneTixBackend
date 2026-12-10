import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { DATE_FORMAT } from '../../appointments/helpers/local-time';
import { HISTORY_STATUSES, type HistoryStatus } from '../helpers/history';
import { INVALID_DATE } from '../helpers/period';

export const INVALID_FILTER =
  'Algún filtro no es válido. Revisa el turno, el estado o el servicio.';

/** El periodo, común al Historial y los Reportes. */
export class PeriodQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsString({ message: INVALID_DATE })
  @Matches(DATE_FORMAT, { message: INVALID_DATE })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-08' })
  @IsOptional()
  @IsString({ message: INVALID_DATE })
  @Matches(DATE_FORMAT, { message: INVALID_DATE })
  to?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_FILTER })
  professionalId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_FILTER })
  serviceId?: string;
}

export class HistoryQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ enum: HISTORY_STATUSES })
  @IsOptional()
  @IsIn(HISTORY_STATUSES, { message: INVALID_FILTER })
  status?: HistoryStatus;
}
