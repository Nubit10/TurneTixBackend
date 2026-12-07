import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SECTION_NAME_ERRORS } from '../helpers/section-names';
import { STRICT_TIME } from '../helpers/shifts';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const TIME = 'La hora debe tener el formato HH:MM, por ejemplo 07:00.';

export class UpdateSettingsDto {
  @ApiProperty({
    description: 'La versión que se tenía delante al abrir la pantalla.',
  })
  @IsInt({
    message: 'Vuelve a cargar la pantalla de configuración antes de guardar.',
  })
  version: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El sonido debe ser verdadero o falso.' })
  soundEnabled?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 1 })
  @IsOptional()
  @IsNumber({}, { message: 'El volumen debe ser un número entre 0 y 1.' })
  @Min(0, { message: 'El volumen debe ser un número entre 0 y 1.' })
  @Max(1, { message: 'El volumen debe ser un número entre 0 y 1.' })
  volume?: number;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'El mensaje debe ser texto.' })
  @MaxLength(200, { message: 'El mensaje no puede pasar de 200 caracteres.' })
  footerMessage?: string;

  @ApiPropertyOptional({ minimum: 5, maximum: 120 })
  @IsOptional()
  @IsInt({ message: 'La duración de la consulta debe ser un número entero.' })
  @Min(5, { message: 'La duración de la consulta va de 5 a 120 minutos.' })
  @Max(120, { message: 'La duración de la consulta va de 5 a 120 minutos.' })
  appointmentMinutes?: number;

  @ApiPropertyOptional({ example: '07:00' })
  @IsOptional()
  @Transform(trim)
  @Matches(STRICT_TIME, { message: TIME })
  morningStart?: string;

  @ApiPropertyOptional({ example: '12:00' })
  @IsOptional()
  @Transform(trim)
  @Matches(STRICT_TIME, { message: TIME })
  morningEnd?: string;

  @ApiPropertyOptional({ example: '13:00' })
  @IsOptional()
  @Transform(trim)
  @Matches(STRICT_TIME, { message: TIME })
  afternoonStart?: string;

  @ApiPropertyOptional({ example: '17:00' })
  @IsOptional()
  @Transform(trim)
  @Matches(STRICT_TIME, { message: TIME })
  afternoonEnd?: string;

  @ApiPropertyOptional({
    description:
      'El objeto entero: `{ [sectionKey]: nombre }`. Lo que no venga vuelve al nombre de fábrica.',
  })
  @IsOptional()
  @IsObject({ message: SECTION_NAME_ERRORS.unknown })
  sectionNames?: Record<string, unknown>;
}
