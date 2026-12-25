import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type {
  OfficeShow,
  ServiceShow,
} from '../../board/helpers/board-columns';
import {
  MAX_SCREEN_OFFICES,
  NAME_MAX,
  sanitizeName,
} from '../../screen-filter/helpers/coverage';
import { SCREEN_SHOWS, ScreenShow } from '../interfaces/screen-show';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const trimName = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? sanitizeName(value) : value;

/** La columna Servicio del televisor (SPEC-21, regla 14). */
export class PresentationBodyDto {
  @ApiPropertyOptional({
    enum: ['program', 'specialty', 'programOrSpecialty'],
  })
  @IsOptional()
  @IsString({ message: 'Esa opción del servicio no existe.' })
  show?: ServiceShow;

  @ApiPropertyOptional({ example: {} })
  @IsOptional()
  @IsObject({ message: 'Las elecciones por consultorio no son válidas.' })
  showByOffice?: Record<string, OfficeShow>;
}

class ScreenNameDto {
  @ApiProperty({ example: 'Televisor entrada' })
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del televisor.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name: string;
}

/** POST /rooms/:id/screens (SPEC-30). */
export class CreateScreenDto extends ScreenNameDto {
  @ApiPropertyOptional({
    enum: SCREEN_SHOWS,
    description:
      'Consultorios: room = los de su sala (de fábrica), offices = los elegidos, all = todos, none = ninguno',
  })
  @IsOptional()
  @IsIn(SCREEN_SHOWS, { message: 'Elige qué muestra el televisor.' })
  show?: ScreenShow;

  @ApiPropertyOptional({
    description:
      'SPEC-41: si muestra las ventanillas de admisión de su sala (de fábrica, sí)',
  })
  @IsOptional()
  @IsBoolean({ message: '"Mostrar ventanillas" debe ser sí o no.' })
  showAdmissions?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description: 'Solo con show = offices',
  })
  @IsOptional()
  @IsArray({ message: 'Los consultorios deben ser una lista.' })
  @ArrayMaxSize(MAX_SCREEN_OFFICES, { message: 'Demasiados consultorios.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los consultorios elegidos no es válido.',
  })
  officeIds?: string[];

  @ApiPropertyOptional({ type: PresentationBodyDto, nullable: true })
  @IsOptional()
  @IsObject({ message: 'Indica la columna Servicio o null.' })
  @ValidateNested()
  @Type(() => PresentationBodyDto)
  presentation?: PresentationBodyDto | null;
}

/** PATCH /screens/:id: varios cambios a la vez, al menos uno (regla 10). */
export class UpdateScreenDto {
  @ApiPropertyOptional({ example: 'Televisor entrada' })
  @IsOptional()
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del televisor.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Moverlo a otra sala' })
  @IsOptional()
  @IsUUID('all', { message: 'La sala indicada no es válida.' })
  roomId?: string;

  @ApiPropertyOptional({
    enum: SCREEN_SHOWS,
    description:
      'Consultorios: room = los de su sala (de fábrica), offices = los elegidos, all = todos, none = ninguno',
  })
  @IsOptional()
  @IsIn(SCREEN_SHOWS, { message: 'Elige qué muestra el televisor.' })
  show?: ScreenShow;

  @ApiPropertyOptional({
    description:
      'SPEC-41: si muestra las ventanillas de admisión de su sala (de fábrica, sí)',
  })
  @IsOptional()
  @IsBoolean({ message: '"Mostrar ventanillas" debe ser sí o no.' })
  showAdmissions?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description: 'Solo con show = offices',
  })
  @IsOptional()
  @IsArray({ message: 'Los consultorios deben ser una lista.' })
  @ArrayMaxSize(MAX_SCREEN_OFFICES, { message: 'Demasiados consultorios.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los consultorios elegidos no es válido.',
  })
  officeIds?: string[];

  @ApiPropertyOptional({
    type: PresentationBodyDto,
    nullable: true,
    description: 'null = la columna general de Ajustes',
  })
  @IsOptional()
  @IsObject({ message: 'Indica la columna Servicio o null.' })
  @ValidateNested()
  @Type(() => PresentationBodyDto)
  presentation?: PresentationBodyDto | null;
}

/** Una sección de la pantalla, en cuadros de 12 × 12 (SPEC-31). */
export class RegionDto {
  @ApiProperty()
  @IsBoolean({ message: 'Indica si la sección se ve.' })
  visible: boolean;

  @ApiProperty({ minimum: 0, maximum: 11 })
  @IsInt({ message: 'La posición de cada sección va en cuadros enteros.' })
  x: number;

  @ApiProperty({ minimum: 0, maximum: 11 })
  @IsInt({ message: 'La posición de cada sección va en cuadros enteros.' })
  y: number;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt({ message: 'El tamaño de cada sección va en cuadros enteros.' })
  w: number;

  @ApiProperty({ minimum: 1, maximum: 12 })
  @IsInt({ message: 'El tamaño de cada sección va en cuadros enteros.' })
  h: number;
}

export class LayoutDto {
  @ApiProperty({ type: RegionDto })
  @IsObject({ message: 'Falta la sección "Turnos".' })
  @ValidateNested()
  @Type(() => RegionDto)
  queue: RegionDto;

  @ApiProperty({ type: RegionDto })
  @IsObject({ message: 'Falta la sección "Video".' })
  @ValidateNested()
  @Type(() => RegionDto)
  video: RegionDto;

  @ApiProperty({ type: RegionDto })
  @IsObject({ message: 'Falta la sección "Imágenes".' })
  @ValidateNested()
  @Type(() => RegionDto)
  images: RegionDto;

  @ApiPropertyOptional({
    default: true,
    description: 'SPEC-35: encabezado (logo, nombre, reloj). Falta = true',
  })
  @IsOptional()
  @IsBoolean({ message: '"Mostrar encabezado" debe ser sí o no.' })
  showHeader?: boolean;
}

export class MediaDto {
  @ApiProperty({
    type: [String],
    nullable: true,
    description: 'null = todos los videos de la galería',
  })
  @IsOptional()
  @IsArray({ message: 'Los videos deben ser una lista.' })
  @ArrayMaxSize(50, { message: 'Demasiados videos.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los videos elegidos no es válido.',
  })
  videoIds: string[] | null;

  @ApiProperty({
    type: [String],
    nullable: true,
    description: 'null = todas las imágenes de la galería',
  })
  @IsOptional()
  @IsArray({ message: 'Las imágenes deben ser una lista.' })
  @ArrayMaxSize(50, { message: 'Demasiadas imágenes.' })
  @IsUUID('all', {
    each: true,
    message: 'Una de las imágenes elegidas no es válida.',
  })
  imageIds: string[] | null;

  @ApiProperty({ minimum: 3, maximum: 120, example: 8 })
  @IsInt({ message: 'El tiempo de cada imagen va en segundos enteros.' })
  slideSeconds: number;

  @ApiProperty({ example: true })
  @IsBoolean({ message: 'Indica si el video va sin sonido.' })
  videoMuted: boolean;
}

/** PUT /screens/:id/display y /rooms/:id/display (SPEC-31). null = de fábrica. */
export class DisplayDto {
  @ApiPropertyOptional({ type: LayoutDto, nullable: true })
  @IsOptional()
  @IsObject({ message: 'Indica el diseño o null.' })
  @ValidateNested()
  @Type(() => LayoutDto)
  layout?: LayoutDto | null;

  @ApiPropertyOptional({ type: MediaDto, nullable: true })
  @IsOptional()
  @IsObject({ message: 'Indica el contenido o null.' })
  @ValidateNested()
  @Type(() => MediaDto)
  media?: MediaDto | null;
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

/** SPEC-37: el código de 6 dígitos que muestra el televisor. */
export class PairScreenDto {
  @ApiProperty({ example: '482193' })
  @IsString({ message: 'Escribe el código que muestra el televisor.' })
  @MaxLength(20, { message: 'El código debe tener 6 dígitos.' })
  code: string;

  @ApiPropertyOptional({
    example: 'Pared norte',
    description: 'Nombre del dispositivo',
  })
  @IsOptional()
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del dispositivo.' })
  @MinLength(1, { message: 'El nombre del dispositivo no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre del dispositivo no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name?: string;
}

/** SPEC-38: `PATCH /screen-devices/:id`. */
export class UpdateDeviceDto {
  @ApiPropertyOptional({
    example: 'Pared norte',
    description: 'Nombre del dispositivo',
  })
  @IsOptional()
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del dispositivo.' })
  @MinLength(1, { message: 'El nombre del dispositivo no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre del dispositivo no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name?: string;

  @ApiPropertyOptional({ description: 'Si este dispositivo dice el llamado' })
  @IsOptional()
  @IsBoolean({ message: '"Con voz" debe ser sí o no.' })
  voice?: boolean;
}

/** SPEC-37: crear el televisor en la sala y vincularlo con su código. */
export class PairRoomScreenDto extends CreateScreenDto {
  @ApiProperty({ example: '482193' })
  @IsString({ message: 'Escribe el código que muestra el televisor.' })
  @MaxLength(20, { message: 'El código debe tener 6 dígitos.' })
  code: string;

  @ApiPropertyOptional({
    example: 'Pared norte',
    description: 'SPEC-38: nombre del dispositivo',
  })
  @IsOptional()
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre del dispositivo.' })
  @MinLength(1, { message: 'El nombre del dispositivo no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre del dispositivo no puede pasar de ${NAME_MAX} caracteres.`,
  })
  deviceName?: string;
}
