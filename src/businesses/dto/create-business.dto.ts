import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsTimeZone,
  Matches,
  MaxLength,
  MinLength,
  IsObject,
  ValidateNested,
} from 'class-validator';

export class BusinessAdminDto {
  @ApiProperty({ example: 'Administrador General' })
  @IsString({ message: 'El nombre del administrador debe ser texto.' })
  @MinLength(3, { message: 'Ingresa el nombre completo del administrador.' })
  @MaxLength(80, { message: 'El nombre no puede superar 80 caracteres.' })
  fullName: string;

  @ApiProperty({ example: 'admin' })
  @IsString({ message: 'El usuario debe ser texto.' })
  @MinLength(3, { message: 'El usuario debe tener al menos 3 caracteres.' })
  @MaxLength(40, { message: 'El usuario no puede superar 40 caracteres.' })
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message:
      'El usuario solo admite letras, números, punto, guion y guion bajo.',
  })
  username: string;

  @ApiProperty({ description: 'Entre 8 y 200 caracteres.' })
  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(8, { message: 'La contraseña debe tener mínimo 8 caracteres.' })
  @MaxLength(200, { message: 'La contraseña es demasiado larga.' })
  password: string;
}

export class CreateBusinessDto {
  @ApiProperty({ example: 'ESE Hospital San Rafael de Chinú' })
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(120, { message: 'El nombre no puede superar 120 caracteres.' })
  name: string;

  @ApiProperty({
    example: 'hospital-chinu',
    description: 'Minúsculas, números y guiones.',
  })
  @IsString({ message: 'El código debe ser texto.' })
  @Matches(/^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/, {
    message:
      'El código debe tener entre 3 y 40 caracteres: minúsculas, números y guiones, sin guion al inicio ni al final.',
  })
  code: string;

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

  @ApiProperty({
    type: BusinessAdminDto,
    description: 'Primer administrador del negocio.',
  })
  @IsObject({ message: 'Faltan los datos del administrador.' })
  @ValidateNested()
  @Type(() => BusinessAdminDto)
  admin: BusinessAdminDto;
}
