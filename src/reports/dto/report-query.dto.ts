import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import {
  INVALID_FILTER,
  PeriodQueryDto,
} from '../../history/dto/history-query.dto';
import { TicketStatus } from '../../tickets/interfaces/ticket-status';

export class ReportQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: INVALID_FILTER })
  officeId?: string;

  @ApiPropertyOptional({ enum: TicketStatus })
  @IsOptional()
  @IsEnum(TicketStatus, { message: INVALID_FILTER })
  status?: TicketStatus;
}
