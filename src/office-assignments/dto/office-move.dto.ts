import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  DATE_FORMAT,
  DATE_MESSAGE,
  optionalReason,
  REASON_MESSAGE,
} from '../../appointments/dto/appointment-fields';
import type { OnConflict } from '../helpers/office-capacity';

export const ON_CONFLICT: OnConflict[] = ['swap', 'continue'];
const ON_CONFLICT_MESSAGE =
  'Indica qué hacer con el médico del consultorio: swap (intercambiar) o continue (moverlo igual).';
const OFFICE_MESSAGE = 'El consultorio indicado no es válido.';

/** Lo que se repite en el temporal, el definitivo y la ficha. */
export class OnConflictDto {
  @ApiPropertyOptional({
    enum: ON_CONFLICT,
    description: 'Tras un 409: intercambiar, o mover igual.',
  })
  @IsOptional()
  @IsIn(ON_CONFLICT, { message: ON_CONFLICT_MESSAGE })
  onConflict?: OnConflict;
}

export class TemporaryOfficeDto extends OnConflictDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: OFFICE_MESSAGE })
  officeId: string;

  @ApiProperty({ example: '2026-12-08', description: 'Primer día, inclusive.' })
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  from: string;

  @ApiProperty({ example: '2026-12-10', description: 'Último día, inclusive.' })
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  to: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(optionalReason)
  @IsString({ message: REASON_MESSAGE })
  @MaxLength(200, { message: REASON_MESSAGE })
  reason?: string;
}

export class UsualOfficeDto extends OnConflictDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: OFFICE_MESSAGE })
  officeId: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Temporales del propio médico que se cancelan con el cambio.',
  })
  @IsOptional()
  @IsArray({
    message: 'Los cambios temporales a cancelar deben ser una lista.',
  })
  @ArrayMaxSize(50, { message: 'Como mucho 50 cambios temporales a la vez.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los cambios temporales indicados no es válido.',
  })
  cancelTemporaries?: string[];
}

export class OptionalDayDto {
  @ApiPropertyOptional({ example: '2026-12-08', description: 'Sin ella, hoy.' })
  @IsOptional()
  @IsString({ message: DATE_MESSAGE })
  @Matches(DATE_FORMAT, { message: DATE_MESSAGE })
  date?: string;
}
