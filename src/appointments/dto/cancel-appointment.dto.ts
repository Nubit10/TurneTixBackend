import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { optionalReason, REASON_MESSAGE } from './appointment-fields';

export class CancelAppointmentDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(optionalReason)
  @IsString({ message: REASON_MESSAGE })
  @MaxLength(200, { message: REASON_MESSAGE })
  reason?: string;
}
