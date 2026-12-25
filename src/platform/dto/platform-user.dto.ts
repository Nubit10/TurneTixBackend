import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { BUSINESS_ROLES, UserRole } from '../../auth/interfaces/user-role';
import type { BusinessRole } from '../../auth/interfaces/user-role';
import { BusinessAdminDto } from '../../businesses/dto/create-business.dto';
import { PaginationDto } from '../../common/dtos/pagination.dto';

export class CreatePlatformUserDto extends BusinessAdminDto {
  @ApiProperty({ description: 'La sede a la que pertenece.' })
  @IsUUID('all', { message: 'Elige la sede de la cuenta.' })
  siteId: string;

  @ApiProperty({ enum: BUSINESS_ROLES })
  @IsIn(BUSINESS_ROLES, { message: 'El rol no es válido.' })
  role: BusinessRole;

  @ApiPropertyOptional({
    description: 'Dueño de la institución: entra a todas las sedes.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si es el dueño de la institución.' })
  isOwner?: boolean;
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Indica si es el dueño de la institución.' })
  isOwner?: boolean;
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

  @ApiPropertyOptional({ enum: BUSINESS_ROLES })
  @IsOptional()
  @IsIn(BUSINESS_ROLES, { message: 'El rol no es válido.' })
  role?: UserRole;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean({ message: 'Ese filtro no es válido.' })
  owners?: boolean;

  @ApiPropertyOptional({ enum: USER_STATES })
  @IsOptional()
  @IsIn(USER_STATES, { message: 'Ese filtro no es válido.' })
  state?: (typeof USER_STATES)[number];
}
