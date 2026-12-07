import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  DATE_FORMAT,
  DATE_MESSAGE,
  optionalReason,
  REASON_MESSAGE,
  STRICT_TIME,
  TIME_MESSAGE,
} from './appointment-fields';

export class RescheduleAppointmentDto {
  @ApiProperty({ example: '2026-12-09' })
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  date: string;

  @ApiProperty({ example: '10:30' })
  @IsString({ message: TIME_MESSAGE })
  @Matches(STRICT_TIME, { message: TIME_MESSAGE })
  time: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Si cambia de médico.' })
  @IsOptional()
  @IsUUID('all', { message: 'Selecciona el profesional.' })
  professionalId?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(optionalReason)
  @IsString({ message: REASON_MESSAGE })
  @MaxLength(200, { message: REASON_MESSAGE })
  reason?: string;
}
