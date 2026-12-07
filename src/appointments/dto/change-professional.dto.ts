import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { REASON_MESSAGE, trim } from './appointment-fields';

const NO_REASON = 'Escribe el motivo del cambio de profesional.';

export class ChangeProfessionalDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Elige el profesional.' })
  professionalId: string;

  @ApiProperty({ example: 'Error en el reporte', minLength: 3, maxLength: 200 })
  @Transform(trim)
  @IsString({ message: NO_REASON })
  @MinLength(3, { message: NO_REASON })
  @MaxLength(200, { message: REASON_MESSAGE })
  reason: string;
}
