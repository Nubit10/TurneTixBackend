import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { trim } from './appointment-fields';

const DOCUMENT_MESSAGE =
  'Escribe el documento del paciente (entre 4 y 20 dígitos).';

const NAME_MESSAGE =
  'Escribe el nombre o el apellido del paciente (al menos 3 letras).';

/**
 * Va en el cuerpo, no en la URL: los proxys escriben la URL en sus registros.
 * Uno de los dos (SPEC-49): hay archivos de citas que no traen el documento.
 */
export class SearchAppointmentsDto {
  @ApiPropertyOptional({ example: 'CC 1.067.890.123' })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: DOCUMENT_MESSAGE })
  @MinLength(4, { message: DOCUMENT_MESSAGE })
  @MaxLength(20, { message: DOCUMENT_MESSAGE })
  document?: string;

  @ApiPropertyOptional({
    example: 'perez ana',
    description: 'Todas las palabras, en cualquier orden. Sin `document`.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: NAME_MESSAGE })
  @MinLength(3, { message: NAME_MESSAGE })
  @MaxLength(120, { message: NAME_MESSAGE })
  name?: string;
}
