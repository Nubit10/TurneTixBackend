import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { trim } from './appointment-fields';

const DOCUMENT_MESSAGE =
  'Escribe el documento del paciente (entre 4 y 20 dígitos).';

/** Va en el cuerpo, no en la URL: los proxys escriben la URL en sus registros. */
export class SearchAppointmentsDto {
  @ApiProperty({ example: 'CC 1.067.890.123' })
  @Transform(trim)
  @IsString({ message: DOCUMENT_MESSAGE })
  @MinLength(4, { message: DOCUMENT_MESSAGE })
  @MaxLength(20, { message: DOCUMENT_MESSAGE })
  document: string;
}
