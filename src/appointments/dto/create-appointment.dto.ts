import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  DATE_FORMAT,
  DATE_MESSAGE,
  STRICT_TIME,
  TIME_MESSAGE,
  trim,
} from './appointment-fields';

export class CreateAppointmentDto {
  @ApiProperty({ example: '1067890123' })
  @Transform(trim)
  @IsString({ message: 'Ingresa al menos 4 dígitos del documento.' })
  @MinLength(4, { message: 'Ingresa al menos 4 dígitos del documento.' })
  @MaxLength(20, {
    message: 'El documento puede tener como mucho 20 caracteres.',
  })
  patientDocument: string;

  @ApiProperty({ example: 'Ana Pérez' })
  @Transform(trim)
  @IsString({ message: 'Ingresa el nombre del paciente.' })
  @MinLength(3, { message: 'Ingresa el nombre del paciente.' })
  @MaxLength(80, { message: 'El nombre no puede pasar de 80 caracteres.' })
  patientName: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Selecciona el profesional.' })
  professionalId: string;

  @ApiProperty({ example: '2026-12-08', description: 'Día local del negocio.' })
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  date: string;

  @ApiProperty({ example: '09:00', description: 'Hora local del negocio.' })
  @IsString({ message: TIME_MESSAGE })
  @Matches(STRICT_TIME, { message: TIME_MESSAGE })
  time: string;
}
