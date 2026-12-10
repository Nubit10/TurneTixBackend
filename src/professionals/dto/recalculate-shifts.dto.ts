import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';
import {
  DATE_FORMAT,
  DATE_MESSAGE,
} from '../../appointments/dto/appointment-fields';

/** Periodo opcional: las dos fechas o ninguna (lo comprueba `periodDays`). */
export class RecalculateShiftsDto {
  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  to?: string;
}
