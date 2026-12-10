import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class RenameScreenDto {
  @ApiProperty({ example: 'Sala de espera 1' })
  @Transform(trim)
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(60, {
    message: 'El nombre es demasiado largo (máximo 60 letras).',
  })
  name: string;
}

/** Lo que escribe el televisor: un PIN mal formado es un PIN equivocado (401). */
export class LinkScreenDto {
  @ApiProperty({ example: 'hospital-chinu' })
  @IsString({ message: 'Escribe el código del negocio.' })
  @MaxLength(64, { message: 'El código del negocio es demasiado largo.' })
  businessCode: string;

  @ApiProperty({ example: '482' })
  @Transform(trim)
  @IsString({ message: 'Escribe el PIN.' })
  @MaxLength(10, { message: 'El PIN es demasiado largo.' })
  pin: string;
}
