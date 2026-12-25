import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsTimeZone,
  MaxLength,
  MinLength,
} from 'class-validator';

/** El código no se cambia: es con lo que entran el personal y los equipos. */
export class UpdateBusinessDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  name?: string;

  @ApiPropertyOptional({ example: 'America/Bogota' })
  @IsOptional()
  @IsTimeZone({ message: 'La zona horaria no es válida (ej: America/Bogota).' })
  timeZone?: string;

  @ApiPropertyOptional({ example: 'Chinú' })
  @IsOptional()
  @IsString({ message: 'El municipio debe ser texto.' })
  @MaxLength(80, { message: 'El municipio no puede superar 80 caracteres.' })
  city?: string;

  @ApiPropertyOptional({ example: 'Córdoba' })
  @IsOptional()
  @IsString({ message: 'El departamento debe ser texto.' })
  @MaxLength(80, {
    message: 'El departamento no puede superar 80 caracteres.',
  })
  department?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El estado debe ser verdadero o falso.' })
  isActive?: boolean;
}
