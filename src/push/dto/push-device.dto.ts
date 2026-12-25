import { Type } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  IsObject,
  ValidateNested,
} from 'class-validator';

const INVALID = 'El navegador no entregó una suscripción válida.';

export class PushKeysDto {
  @IsString({ message: INVALID })
  @MaxLength(120, { message: INVALID })
  p256dh: string;

  @IsString({ message: INVALID })
  @MaxLength(60, { message: INVALID })
  auth: string;
}

export class PushDeviceDto {
  @IsString({ message: INVALID })
  @MaxLength(1000, { message: INVALID })
  endpoint: string;

  @IsObject({ message: INVALID })
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys: PushKeysDto;

  @IsString({ message: 'El nombre del equipo debe ser texto.' })
  @MinLength(1, { message: 'Falta el nombre del equipo.' })
  @MaxLength(80, {
    message: 'El nombre del equipo no puede superar 80 caracteres.',
  })
  device: string;

  /** `https://dominio` donde se activó. */
  @IsOptional()
  @IsString({ message: 'La dirección del sitio debe ser texto.' })
  @MaxLength(200, { message: 'La dirección del sitio es demasiado larga.' })
  @Matches(/^https?:\/\/[^/?#\s]+$/, {
    message: 'La dirección del sitio no es válida.',
  })
  site?: string;
}
