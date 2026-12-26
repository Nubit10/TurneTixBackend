import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  DESK_NAME_MAX,
  DESK_NUMBER_MAX,
  NOT_A_CLERK,
} from '../helpers/admission-rules';
import { MAX_FUNCTIONS } from '../helpers/desk-functions';

const FUNCTIONS_MESSAGE = 'Elige las funciones de la lista.';
const NUMBER_MESSAGE = `El número de la ventanilla va de 1 a ${DESK_NUMBER_MAX}.`;

/** `POST /admissions/tickets` (SPEC-36, regla 7–10). La forma del nombre, en el servicio. */
export class RegisterAdmissionDto {
  @ApiProperty({ example: 'Juan' })
  @IsString({ message: 'Escribe el nombre.' })
  firstName: string;

  @ApiProperty({ example: 'Pérez' })
  @IsString({ message: 'Escribe el apellido.' })
  lastName: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'La admisión (sala) a la que va. SPEC-47: obligatoria si la cuenta puede mandar a varias',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Elige a qué sala va.' })
  roomId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'SPEC-63: la ventanilla a la que va. Obligatoria si la sala tiene varias activas; con ella no hace falta `roomId`',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Elige a qué ventanilla va.' })
  deskId?: string;

  @ApiPropertyOptional({
    description: 'true = registrarla aunque ya esté esperando en esa sala',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si se registra otra vez.' })
  confirmDuplicate?: boolean;
}

/** `PATCH /admissions/tickets/:id`: nombre, ventanilla y/o sala, mientras espera. */
export class EditAdmissionDto {
  @ApiPropertyOptional({ example: 'Juan' })
  @IsOptional()
  @IsString({ message: 'Escribe el nombre.' })
  firstName?: string;

  @ApiPropertyOptional({ example: 'Pérez' })
  @IsOptional()
  @IsString({ message: 'Escribe el apellido.' })
  lastName?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Elige a qué sala va.' })
  roomId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'SPEC-63: pasarla a otra ventanilla',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Elige a qué ventanilla va.' })
  deskId?: string;
}

/** `GET /admissions/desk`. */
export class DeskQueryDto {
  @ApiProperty({ format: 'uuid', description: 'La ventanilla de admisión' })
  @IsUUID('all', { message: 'Elige tu ventanilla.' })
  officeId: string;
}

/**
 * `POST /admissions/next` y `/admissions/tickets/:id/call`. `openTicketId` es
 * OBLIGATORIO (uuid o null): a quién cree la pantalla que tiene abierto.
 */
export class AdmissionCallDto extends DeskQueryDto {
  @ApiProperty({ format: 'uuid', nullable: true })
  @ValidateIf((o: AdmissionCallDto) => o.openTicketId !== null)
  @IsUUID('all', {
    message: 'La pantalla está desactualizada. Recarga la página.',
  })
  openTicketId: string | null;
}

/** `POST /admissions/tickets/:id/repeat`. */
export class AdmissionRepeatDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'El conteo de llamados no es válido.' })
  @Min(0, { message: 'El conteo de llamados no es válido.' })
  timesCalledSeen?: number;
}

/** `POST /rooms/:id/desks`. */
export class CreateDeskDto {
  @ApiPropertyOptional({
    example: 'Ventanilla 1',
    description: 'Falta = "Ventanilla N"',
  })
  @IsOptional()
  @IsString({ message: 'El nombre de la ventanilla debe ser texto.' })
  @MaxLength(DESK_NAME_MAX, {
    message: `El nombre de la ventanilla no puede pasar de ${DESK_NAME_MAX} caracteres.`,
  })
  name?: string;

  @ApiProperty({ example: 1, minimum: 1, maximum: DESK_NUMBER_MAX })
  @Type(() => Number)
  @IsInt({ message: NUMBER_MESSAGE })
  @Min(1, { message: NUMBER_MESSAGE })
  @Max(DESK_NUMBER_MAX, { message: NUMBER_MESSAGE })
  number: number;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'SPEC-44: la admisionista que la atiende; null = nadie',
  })
  @IsOptional()
  @IsUUID('all', { message: NOT_A_CLERK })
  userId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'SPEC-63: lo que hace; reemplaza lo que tenía, [] = nada',
  })
  @IsOptional()
  @IsArray({ message: FUNCTIONS_MESSAGE })
  @ArrayMaxSize(MAX_FUNCTIONS, { message: FUNCTIONS_MESSAGE })
  @IsUUID('all', { each: true, message: FUNCTIONS_MESSAGE })
  functionIds?: string[];
}

/** `PATCH /desks/:id`. */
export class UpdateDeskDto {
  @ApiPropertyOptional({ example: 'Ventanilla 1' })
  @IsOptional()
  @IsString({ message: 'El nombre de la ventanilla debe ser texto.' })
  @MaxLength(DESK_NAME_MAX, {
    message: `El nombre de la ventanilla no puede pasar de ${DESK_NAME_MAX} caracteres.`,
  })
  name?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: DESK_NUMBER_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: NUMBER_MESSAGE })
  @Min(1, { message: NUMBER_MESSAGE })
  @Max(DESK_NUMBER_MAX, { message: NUMBER_MESSAGE })
  number?: number;

  @ApiPropertyOptional({ format: 'uuid', description: 'Moverla a otra sala' })
  @IsOptional()
  @IsUUID('all', { message: 'La sala indicada no existe.' })
  roomId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Indica si la ventanilla está activa.' })
  isActive?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'SPEC-44: la admisionista que la atiende; null = nadie',
  })
  @IsOptional()
  @IsUUID('all', { message: NOT_A_CLERK })
  userId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'SPEC-63: lo que hace; reemplaza lo que tenía, [] = nada',
  })
  @IsOptional()
  @IsArray({ message: FUNCTIONS_MESSAGE })
  @ArrayMaxSize(MAX_FUNCTIONS, { message: FUNCTIONS_MESSAGE })
  @IsUUID('all', { each: true, message: FUNCTIONS_MESSAGE })
  functionIds?: string[];
}
