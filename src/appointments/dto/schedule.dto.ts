import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Shift } from '../../professionals/interfaces/shift';
import { DayDto } from './list-appointments.dto';

export const PAGE_SIZE = 10;
const MAX_PAGE = 50;
const LIMIT_MESSAGE = `El límite debe ser un número entre 1 y ${MAX_PAGE}.`;

/** La agenda de una jornada (SPEC-12): `date` obligatorio, como antes. */
export class ScheduleDto extends DayDto {
  @ApiPropertyOptional({
    enum: [Shift.MORNING, Shift.AFTERNOON],
    description: 'Sin ella, la mañana.',
  })
  @IsOptional()
  @IsIn([Shift.MORNING, Shift.AFTERNOON], {
    message: 'La jornada debe ser MORNING o AFTERNOON.',
  })
  shift?: Shift.MORNING | Shift.AFTERNOON;

  @ApiPropertyOptional({
    description: 'Paciente (nombre o cédula), médico o consultorio.',
  })
  @IsOptional()
  @IsString({ message: 'La búsqueda debe ser un texto.' })
  @MaxLength(100, {
    message: 'La búsqueda puede tener como mucho 100 caracteres.',
  })
  q?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'El servicio indicado no es válido.' })
  serviceId?: string;

  @ApiPropertyOptional({ default: PAGE_SIZE, maximum: MAX_PAGE })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: LIMIT_MESSAGE })
  @Min(1, { message: LIMIT_MESSAGE })
  @Max(MAX_PAGE, { message: LIMIT_MESSAGE })
  limit?: number;
}

/** Las citas siguientes de una tarjeta. */
export class SchedulePageDto extends ScheduleDto {
  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'El desplazamiento debe ser un número entero.' })
  @Min(0, { message: 'El desplazamiento no puede ser negativo.' })
  offset?: number;
}
