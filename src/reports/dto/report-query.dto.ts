import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import {
  INVALID_FILTER,
  PeriodQueryDto,
} from '../../history/dto/history-query.dto';
import { FLOOR_MAX } from '../../rooms/helpers/floor';
import { TicketStatus } from '../../tickets/interfaces/ticket-status';

export class ReportQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_FILTER })
  officeId?: string;

  /** SPEC-62: la sala de espera; con `floor`, se cumplen los dos. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_FILTER })
  roomId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: FLOOR_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: INVALID_FILTER })
  @Min(1, { message: INVALID_FILTER })
  @Max(FLOOR_MAX, { message: INVALID_FILTER })
  floor?: number;

  @ApiPropertyOptional({ enum: TicketStatus })
  @IsOptional()
  @IsEnum(TicketStatus, { message: INVALID_FILTER })
  status?: TicketStatus;
}
