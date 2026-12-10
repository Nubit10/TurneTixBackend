import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  BOARD_FIELDS,
  type BoardField,
  MAX_ABBREVIATIONS,
  MAX_BACKGROUND,
  type OfficeShow,
  SERVICE_SHOWS,
  type ServiceShow,
} from '../helpers/board-columns';

export class BoardColumnDto {
  @ApiProperty({ enum: BOARD_FIELDS })
  @IsIn(BOARD_FIELDS, { message: 'Esa columna no existe.' })
  field: BoardField;

  @ApiProperty({ example: 'Paciente' })
  @IsString({ message: 'El título de la columna debe ser texto.' })
  @MaxLength(60, { message: 'El título de la columna es demasiado largo.' })
  title: string;

  @ApiProperty()
  @IsBoolean({ message: 'Indica si la columna está activa.' })
  active: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El icono del servicio es sí o no.' })
  serviceIcon?: boolean;

  @ApiPropertyOptional({ enum: SERVICE_SHOWS })
  @IsOptional()
  @IsIn(SERVICE_SHOWS, { message: 'Esa opción del servicio no existe.' })
  show?: ServiceShow;

  @ApiPropertyOptional({ example: {} })
  @IsOptional()
  @IsObject({ message: 'Las elecciones por consultorio no son válidas.' })
  showByOffice?: Record<string, OfficeShow>;
}

export class AbbreviationDto {
  @ApiProperty({ example: 'Consulta externa' })
  @IsString({ message: 'El nombre que se abrevia debe ser texto.' })
  @MaxLength(120, { message: 'El nombre que se abrevia es demasiado largo.' })
  name: string;

  @ApiProperty({ example: 'C. EXT.' })
  @IsString({ message: 'La abreviatura debe ser texto.' })
  @MaxLength(60, { message: 'La abreviatura es demasiado larga.' })
  short: string;
}

/** Todo junto, con la versión vista (como el resto de los ajustes). */
export class UpdateBoardSettingsDto {
  @ApiProperty({ type: [BoardColumnDto] })
  @IsArray({ message: 'Las columnas no son válidas.' })
  @ArrayMaxSize(BOARD_FIELDS.length, { message: 'Hay columnas de más.' })
  @ValidateNested({ each: true })
  @Type(() => BoardColumnDto)
  columns: BoardColumnDto[];

  @ApiProperty({ type: [AbbreviationDto] })
  @IsArray({ message: 'Las abreviaturas no son válidas.' })
  @ArrayMaxSize(MAX_ABBREVIATIONS, {
    message: `Como mucho ${MAX_ABBREVIATIONS} abreviaturas.`,
  })
  @ValidateNested({ each: true })
  @Type(() => AbbreviationDto)
  abbreviations: AbbreviationDto[];

  @ApiProperty({ example: '' })
  @IsString({ message: 'El fondo no es válido.' })
  @MaxLength(MAX_BACKGROUND, {
    message: 'La dirección de la imagen de fondo es demasiado larga.',
  })
  background: string;

  @ApiProperty({ example: 3 })
  @IsInt({ message: 'Falta la versión de los ajustes que viste.' })
  @Min(1, { message: 'Falta la versión de los ajustes que viste.' })
  version: number;
}
