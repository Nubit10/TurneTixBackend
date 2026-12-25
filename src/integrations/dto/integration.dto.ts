import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { EVENT_TYPES } from '../helpers/event-plan';
import { SCOPES } from '../helpers/scopes';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;
const trimUrl = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export const SUBSCRIBABLE = ['*', ...EVENT_TYPES] as const;

export class CreateIntegrationDto {
  @ApiProperty({ example: 'Salud Plus' })
  @Transform(trim)
  @IsString({ message: 'Escribe el nombre de la conexión.' })
  @MinLength(1, { message: 'Escribe el nombre de la conexión.' })
  @MaxLength(60, { message: 'El nombre puede tener como mucho 60 caracteres.' })
  name: string;

  @ApiProperty({ enum: SCOPES, isArray: true })
  @IsArray({ message: 'Elige al menos un permiso.' })
  @ArrayMinSize(1, { message: 'Elige al menos un permiso.' })
  @IsIn(SCOPES, { each: true, message: 'Uno de los permisos no existe.' })
  scopes: string[];

  @ApiPropertyOptional({
    example: 'https://saludplus.example.com/digiturno/webhook',
    nullable: true,
  })
  @IsOptional()
  @Transform(trimUrl)
  @ValidateIf((_, v) => v !== null)
  @IsString({ message: 'La URL del webhook no es válida.' })
  webhookUrl?: string | null;

  @ApiPropertyOptional({ enum: SUBSCRIBABLE, isArray: true, default: ['*'] })
  @IsOptional()
  @IsArray({ message: 'Elige qué eventos recibe.' })
  @ArrayMinSize(1, { message: 'Elige al menos un evento (o todos).' })
  @ArrayMaxSize(SUBSCRIBABLE.length)
  @IsIn(SUBSCRIBABLE, { each: true, message: 'Uno de los eventos no existe.' })
  events?: string[];
}

export class UpdateIntegrationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Escribe el nombre de la conexión.' })
  @MinLength(1, { message: 'Escribe el nombre de la conexión.' })
  @MaxLength(60, { message: 'El nombre puede tener como mucho 60 caracteres.' })
  name?: string;

  @ApiPropertyOptional({ enum: SCOPES, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Elige al menos un permiso.' })
  @ArrayMinSize(1, { message: 'Elige al menos un permiso.' })
  @IsIn(SCOPES, { each: true, message: 'Uno de los permisos no existe.' })
  scopes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'isActive tiene que ser verdadero o falso.' })
  isActive?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trimUrl)
  @ValidateIf((_, v) => v !== null)
  @IsString({ message: 'La URL del webhook no es válida.' })
  webhookUrl?: string | null;

  @ApiPropertyOptional({ enum: SUBSCRIBABLE, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Elige qué eventos recibe.' })
  @ArrayMinSize(1, { message: 'Elige al menos un evento (o todos).' })
  @IsIn(SUBSCRIBABLE, { each: true, message: 'Uno de los eventos no existe.' })
  events?: string[];
}

export class RotateSecretDto {
  @ApiProperty({ enum: ['inbound', 'webhook'] })
  @IsIn(['inbound', 'webhook'], {
    message: 'Indica qué secreto: inbound o webhook.',
  })
  which: 'inbound' | 'webhook';
}

export class DeliveriesQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING', 'DELIVERED', 'FAILED'] })
  @IsOptional()
  @IsIn(['PENDING', 'DELIVERED', 'FAILED'], { message: 'Estado no válido.' })
  status?: 'PENDING' | 'DELIVERED' | 'FAILED';

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  offset?: number;
}
