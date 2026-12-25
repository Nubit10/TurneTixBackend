import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DATE_FORMAT } from '../../appointments/helpers/local-time';
import { STRICT_TIME } from '../../settings/helpers/shifts';
import { SUPPORT_HOURS_LIMITS } from '../helpers/support-hours';

const TIME = { message: 'Cada hora debe tener el formato HH:MM.' };
const DATE = { message: 'Cada fecha debe tener el formato AAAA-MM-DD.' };
const SHIFTS_LIST = { message: 'Las horas de un día deben ir en una lista.' };
const TOO_MANY_SHIFTS = {
  message: `Un día puede tener hasta ${SUPPORT_HOURS_LIMITS.shiftsPerDay} jornadas.`,
};

export class SupportShiftDto {
  @Matches(STRICT_TIME, TIME)
  from: string;

  @Matches(STRICT_TIME, TIME)
  to: string;
}

export class SupportWeekDayDto {
  @IsInt({ message: 'El día debe ir de 0 (domingo) a 6 (sábado).' })
  @Min(0, { message: 'El día debe ir de 0 (domingo) a 6 (sábado).' })
  @Max(6, { message: 'El día debe ir de 0 (domingo) a 6 (sábado).' })
  day: number;

  @IsArray(SHIFTS_LIST)
  @ArrayMaxSize(SUPPORT_HOURS_LIMITS.shiftsPerDay, TOO_MANY_SHIFTS)
  @ValidateNested({ each: true })
  @Type(() => SupportShiftDto)
  shifts: SupportShiftDto[];
}

export class SupportSpecialDayDto {
  @Matches(DATE_FORMAT, DATE)
  from: string;

  @Matches(DATE_FORMAT, DATE)
  to: string;

  /** Vacío: ese día está cerrado. */
  @IsArray(SHIFTS_LIST)
  @ArrayMaxSize(SUPPORT_HOURS_LIMITS.shiftsPerDay, TOO_MANY_SHIFTS)
  @ValidateNested({ each: true })
  @Type(() => SupportShiftDto)
  shifts: SupportShiftDto[];

  @IsString({ message: 'El motivo debe ser texto.' })
  @MaxLength(SUPPORT_HOURS_LIMITS.noteLength, {
    message: `El motivo puede tener hasta ${SUPPORT_HOURS_LIMITS.noteLength} caracteres.`,
  })
  note: string;
}

/** El horario completo: se guarda entero, no por partes. */
export class SupportHoursDto {
  @IsArray({ message: 'La semana debe ser una lista de días.' })
  @ArrayMaxSize(7, { message: 'La semana tiene siete días.' })
  @ValidateNested({ each: true })
  @Type(() => SupportWeekDayDto)
  week: SupportWeekDayDto[];

  @IsBoolean({ message: 'Indica si se cierra en festivos.' })
  closedOnHolidays: boolean;

  @IsArray({ message: 'Los días especiales deben ir en una lista.' })
  @ArrayMaxSize(SUPPORT_HOURS_LIMITS.specialDays, {
    message: `Puede haber hasta ${SUPPORT_HOURS_LIMITS.specialDays} días especiales.`,
  })
  @ValidateNested({ each: true })
  @Type(() => SupportSpecialDayDto)
  specialDays: SupportSpecialDayDto[];

  @IsBoolean({ message: 'Indica si los avisos suenan fuera de horario.' })
  ringOffHours: boolean;

  @IsBoolean({ message: 'Indica si se reciben tickets fuera de horario.' })
  acceptsOffHours: boolean;
}
