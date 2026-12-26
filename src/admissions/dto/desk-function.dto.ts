import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { FUNCTION_NAME_MAX } from '../helpers/desk-functions';

/** `POST /desk-functions` y `PATCH /desk-functions/:id` (SPEC-63). */
export class DeskFunctionDto {
  @ApiProperty({ example: 'Reclamar resultados', maxLength: FUNCTION_NAME_MAX })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value,
  )
  @IsString({ message: 'Escribe el nombre de la función.' })
  @IsNotEmpty({ message: 'Escribe el nombre de la función.' })
  @MaxLength(FUNCTION_NAME_MAX, {
    message: `El nombre de la función no puede pasar de ${FUNCTION_NAME_MAX} caracteres.`,
  })
  name: string;
}
