import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CLIENT_ROLES, UserRole } from '../../auth/interfaces/user-role';
import type { ClientRole } from '../../auth/interfaces/user-role';
import { BusinessAdminDto } from '../../businesses/dto/create-business.dto';
import { PaginationDto } from '../../common/dtos/pagination.dto';

export class CreatePlatformUserDto extends BusinessAdminDto {
  @ApiProperty({
    description:
      'La sede a la que pertenece. Para un dueño, cualquiera de su institución.',
  })
  @IsUUID('all', { message: 'Elige la sede de la cuenta.' })
  siteId: string;

  @ApiProperty({ enum: CLIENT_ROLES })
  @IsIn(CLIENT_ROLES, { message: 'El rol no es válido.' })
  role: ClientRole;

  @ApiPropertyOptional({
    description: 'Un administrador de todas las sedes, también las futuras.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si administra todas las sedes.' })
  allSites?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description: 'O la lista completa de las que administra.',
  })
  @IsOptional()
  @IsArray({ message: 'Las sedes que administra deben ser una lista.' })
  @ArrayMinSize(1, { message: 'Elige al menos una sede.' })
  @ArrayMaxSize(100, { message: 'Hasta 100 sedes por administrador.' })
  @ArrayUnique({ message: 'Hay una sede repetida.' })
  @IsUUID('all', {
    each: true,
    message: 'Una de las sedes elegidas no es válida.',
  })
  siteIds?: string[];
}

export class UpdatePlatformUserDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'Ingresa el nombre completo.' })
  @MaxLength(80, { message: 'El nombre no puede superar 80 caracteres.' })
  fullName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'El usuario debe ser texto.' })
  @MinLength(3, { message: 'El usuario debe tener al menos 3 caracteres.' })
  @MaxLength(40, { message: 'El usuario no puede superar 40 caracteres.' })
  @Matches(/^[a-zA-Z0-9._-]+$/, {
    message:
      'El usuario solo admite letras, números, punto, guion y guion bajo.',
  })
  username?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(8, { message: 'La contraseña debe tener mínimo 8 caracteres.' })
  @MaxLength(200, { message: 'La contraseña es demasiado larga.' })
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El estado debe ser verdadero o falso.' })
  isActive?: boolean;

  @ApiPropertyOptional({
    description: 'Un administrador de todas las sedes, también las futuras.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si administra todas las sedes.' })
  allSites?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description: 'O la lista completa de las que administra.',
  })
  @IsOptional()
  @IsArray({ message: 'Las sedes que administra deben ser una lista.' })
  @ArrayMinSize(1, { message: 'Elige al menos una sede.' })
  @ArrayMaxSize(100, { message: 'Hasta 100 sedes por administrador.' })
  @ArrayUnique({ message: 'Hay una sede repetida.' })
  @IsUUID('all', {
    each: true,
    message: 'Una de las sedes elegidas no es válida.',
  })
  siteIds?: string[];
}

/** `in`: entró en los últimos 30 días; `out`: no. `off`: apagada. */
export const USER_STATES = ['in', 'out', 'off'] as const;

export class ListPlatformUsersDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'Nombre, usuario, sede o cliente.' })
  @IsOptional()
  @IsString({ message: 'La búsqueda debe ser texto.' })
  @MaxLength(80, { message: 'La búsqueda es demasiado larga.' })
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'El cliente elegido no es válido.' })
  clientId?: string;

  @ApiPropertyOptional({ enum: CLIENT_ROLES })
  @IsOptional()
  @IsIn(CLIENT_ROLES, { message: 'El rol no es válido.' })
  role?: UserRole;

  @ApiPropertyOptional({
    description: 'Solo administradores de varias sedes o de todas.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean({ message: 'Ese filtro no es válido.' })
  severalSites?: boolean;

  @ApiPropertyOptional({ enum: USER_STATES })
  @IsOptional()
  @IsIn(USER_STATES, { message: 'Ese filtro no es válido.' })
  state?: (typeof USER_STATES)[number];
}
