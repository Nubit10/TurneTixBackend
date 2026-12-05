import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ASSIGNABLE_SECTION_KEYS } from '../../auth/interfaces/sections';
import { UserRole } from '../../auth/interfaces/user-role';

export class CreateUserDto {
  @ApiProperty({ example: 'Ana Pérez' })
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'Ingresa el nombre completo.' })
  @MaxLength(80, { message: 'El nombre no puede superar 80 caracteres.' })
  fullName: string;

  @ApiProperty({ example: 'ana.perez' })
  @IsString({ message: 'El usuario debe ser texto.' })
  @MinLength(3, { message: 'El usuario debe tener al menos 3 caracteres.' })
  @MaxLength(40, { message: 'El usuario no puede superar 40 caracteres.' })
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message:
      'El usuario solo admite letras, números, punto, guion y guion bajo.',
  })
  username: string;

  @ApiProperty({ enum: [UserRole.ADMIN, UserRole.OPERATOR] })
  @IsIn([UserRole.ADMIN, UserRole.OPERATOR], {
    message: 'El rol debe ser ADMIN u OPERATOR.',
  })
  role: UserRole.ADMIN | UserRole.OPERATOR;

  @ApiPropertyOptional({ example: 'Admisiones', nullable: true })
  @IsOptional()
  @IsString({ message: 'El área debe ser texto.' })
  @MaxLength(60, { message: 'El área no puede superar 60 caracteres.' })
  area?: string | null;

  @ApiProperty({ description: 'Entre 8 y 200 caracteres.' })
  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(8, { message: 'La contraseña debe tener mínimo 8 caracteres.' })
  @MaxLength(200, { message: 'La contraseña es demasiado larga.' })
  password: string;

  @ApiPropertyOptional({
    type: [String],
    nullable: true,
    description:
      'Llaves de sección (GET /api/auth/sections). null = las de su rol.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsArray({ message: 'Las secciones deben ser una lista.' })
  @ArrayUnique({ message: 'Hay secciones repetidas.' })
  @IsIn(ASSIGNABLE_SECTION_KEYS, {
    each: true,
    message: 'Alguna de las secciones indicadas no existe en el sistema.',
  })
  sections?: string[] | null;
}
