import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ASSIGNABLE_SECTION_KEYS } from '../../auth/interfaces/sections';
import {
  BUSINESS_ROLES,
  type BusinessRole,
} from '../../auth/interfaces/user-role';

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

  @ApiProperty({ enum: BUSINESS_ROLES })
  @IsIn(BUSINESS_ROLES, {
    message: 'El rol debe ser Administrador, Admisionista o Portero.',
  })
  role: BusinessRole;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'SPEC-36: sala donde opera (admisionista y portero). null = sin sala fija. Se ignora para un administrador.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'La sala elegida no existe.' })
  roomId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'SPEC-41: consultorios a los que envía personas (solo admisionista; con otro rol se ignora)',
  })
  @IsOptional()
  @IsArray({ message: 'Los consultorios deben ser una lista.' })
  @ArrayUnique({ message: 'Hay consultorios repetidos.' })
  @ArrayMaxSize(300, { message: 'Demasiados consultorios.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los consultorios elegidos no es válido.',
  })
  referralOfficeIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'SPEC-47: admisiones (salas) a las que puede mandar un portero; [] = todas. Con otro rol se ignora',
  })
  @IsOptional()
  @IsArray({ message: 'Las salas deben ser una lista.' })
  @ArrayUnique({ message: 'Hay salas repetidas.' })
  @ArrayMaxSize(100, { message: 'Demasiadas salas.' })
  @IsUUID('all', {
    each: true,
    message: 'Una de las salas elegidas no es válida.',
  })
  admissionRoomIds?: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description:
      'SPEC-47: la ventanilla fija de una admisionista; null = la elige al entrar. Con otro rol se ignora',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'La ventanilla elegida no es válida.' })
  deskId?: string | null;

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
