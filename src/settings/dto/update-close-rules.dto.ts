import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, Matches, Max, Min } from 'class-validator';
import { MAX_CLOSE_GRACE_MINUTES } from '../helpers/initial-settings';
import { STRICT_TIME } from '../helpers/shifts';

const FORMAT =
  'Escribe la hora en formato HH:MM de 24 horas (por ejemplo 12:35).';
const GRACE = `Los minutos de espera deben estar entre 0 y ${MAX_CLOSE_GRACE_MINUTES}.`;

/** Las tres juntas (sin recortar: "HH:MM" estricto, como el monolito). */
export class UpdateCloseRulesDto {
  @ApiProperty({ example: '12:35' })
  @IsString({ message: FORMAT })
  @Matches(STRICT_TIME, { message: FORMAT })
  morningCutoff: string;

  @ApiProperty({ example: '19:00' })
  @IsString({ message: FORMAT })
  @Matches(STRICT_TIME, { message: FORMAT })
  afternoonCutoff: string;

  @ApiProperty({ example: 30 })
  @IsInt({ message: GRACE })
  @Min(0, { message: GRACE })
  @Max(MAX_CLOSE_GRACE_MINUTES, { message: GRACE })
  closeGraceMinutes: number;
}
