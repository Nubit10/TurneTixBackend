import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type {
  OfficeShow,
  ServiceShow,
} from '../../board/helpers/board-columns';
import {
  GROUP_NAME_MAX,
  MAX_COVERED_ITEMS,
  MAX_COVERED_SERVICES,
  NO_SERVICE,
  sanitizeGroupName,
} from '../helpers/coverage';

const trimName = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? sanitizeGroupName(value) : value;

export class CoverageDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Uno de los servicios elegidos no es válido.' })
  serviceId: string;

  @ApiProperty({ description: 'El servicio entero' })
  @IsBoolean({ message: 'Indica si cubre todo el servicio.' })
  all: boolean;

  @ApiProperty({ description: 'Médicos sin programa ni especialidad vigentes' })
  @IsBoolean({ message: 'Indica si cubre la consulta general.' })
  generalConsultation: boolean;

  @ApiProperty({ type: [String] })
  @IsArray({ message: 'Los programas deben ser una lista.' })
  @ArrayMaxSize(MAX_COVERED_ITEMS, { message: 'Demasiados programas.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los programas elegidos no es válido.',
  })
  programIds: string[];

  @ApiPropertyOptional({ type: [String], description: 'Falta = ninguna' })
  @IsOptional()
  @IsArray({ message: 'Las especialidades deben ser una lista.' })
  @ArrayMaxSize(MAX_COVERED_ITEMS, { message: 'Demasiadas especialidades.' })
  @IsUUID('all', {
    each: true,
    message: 'Una de las especialidades elegidas no es válida.',
  })
  specialtyIds?: string[];
}

class NameAndCoverage {
  @ApiProperty({ example: 'Sala PYM' })
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del grupo.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(GROUP_NAME_MAX, {
    message: `El nombre no puede pasar de ${GROUP_NAME_MAX} caracteres.`,
  })
  name: string;

  @ApiProperty({ type: [CoverageDto] })
  @IsArray({ message: NO_SERVICE })
  @ArrayMinSize(1, { message: NO_SERVICE })
  @ArrayMaxSize(MAX_COVERED_SERVICES, { message: 'Demasiados servicios.' })
  @ValidateNested({ each: true })
  @Type(() => CoverageDto)
  coverage: CoverageDto[];
}

export class CreateScreenGroupDto extends NameAndCoverage {}

/** Un solo cambio por petición (regla 4): lo comprueba el servicio. */
export class UpdateScreenGroupDto {
  @ApiPropertyOptional({ example: 'Sala PYM' })
  @IsOptional()
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del grupo.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(GROUP_NAME_MAX, {
    message: `El nombre no puede pasar de ${GROUP_NAME_MAX} caracteres.`,
  })
  name?: string;

  @ApiPropertyOptional({ type: [CoverageDto] })
  @IsOptional()
  @IsArray({ message: NO_SERVICE })
  @ArrayMinSize(1, { message: NO_SERVICE })
  @ArrayMaxSize(MAX_COVERED_SERVICES, { message: 'Demasiados servicios.' })
  @ValidateNested({ each: true })
  @Type(() => CoverageDto)
  coverage?: CoverageDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Indica si el grupo está activo.' })
  isActive?: boolean;
}

export class PresentationBodyDto {
  @ApiProperty()
  @IsOptional()
  @IsString({ message: 'Esa opción del servicio no existe.' })
  show?: ServiceShow;

  @ApiPropertyOptional({ example: {} })
  @IsOptional()
  @IsObject({ message: 'Las elecciones por consultorio no son válidas.' })
  showByOffice?: Record<string, OfficeShow>;
}

export class PutPresentationDto {
  @ApiProperty({
    type: PresentationBodyDto,
    nullable: true,
    description: 'null = la columna general de Ajustes',
  })
  @ValidateIf((o: PutPresentationDto) => o.presentation !== null)
  @IsObject({ message: 'Indica la presentación o null.' })
  @ValidateNested()
  @Type(() => PresentationBodyDto)
  presentation: PresentationBodyDto | null;
}

export class AssignScreenGroupDto {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'null = sin grupo: muestra todo',
  })
  @ValidateIf((o: AssignScreenGroupDto) => o.groupId !== null)
  @IsUUID('all', { message: 'El grupo indicado no es válido.' })
  groupId: string | null;
}
