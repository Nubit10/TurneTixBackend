import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { DATE_FORMAT, DATE_MESSAGE } from './appointment-fields';

export class ListAppointmentsDto {
  @ApiPropertyOptional({ example: '2026-12-08', description: 'Sin ella, hoy.' })
  @IsOptional()
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  date?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'El profesional indicado no es válido.' })
  professionalId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'El servicio indicado no es válido.' })
  serviceId?: string;
}

export class DayDto {
  @ApiPropertyOptional({ example: '2026-12-08' })
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  date: string;
}
