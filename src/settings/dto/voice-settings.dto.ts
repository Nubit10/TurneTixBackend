import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_PHRASE,
  MAX_SPEED,
  MIN_SPEED,
  NAME_FORMATS,
  type NameFormat,
  VOICE_GENDERS,
  VOICE_PIECES,
  type VoiceGender,
  type VoicePiece,
} from '../helpers/voice';
import { SPEAKER_IDS } from '../helpers/speakers';

/** La voz como la tiene el administrador en pantalla (SPEC-22). */
export class VoiceSettingsDto {
  @ApiProperty()
  @IsBoolean({ message: 'Indica si la voz está encendida.' })
  enabled: boolean;

  @ApiProperty({
    enum: VOICE_PIECES,
    isArray: true,
    example: ['patient', 'office'],
  })
  @IsArray({ message: 'Los datos que se dicen no son válidos.' })
  @ArrayMinSize(1, { message: 'Elige al menos un dato para la voz.' })
  @ArrayMaxSize(VOICE_PIECES.length, {
    message: 'Cada dato puede ir una sola vez.',
  })
  @IsIn(VOICE_PIECES, {
    each: true,
    message: 'Ese dato no se puede decir en la voz.',
  })
  pieces: VoicePiece[];

  @ApiProperty({ enum: NAME_FORMATS })
  @IsIn(NAME_FORMATS, { message: 'El nombre es corto o completo.' })
  nameFormat: NameFormat;

  @ApiProperty({ example: 1 })
  @IsNumber({}, { message: 'La velocidad debe ser un número.' })
  @Min(MIN_SPEED, {
    message: `La velocidad va de ${MIN_SPEED} a ${MAX_SPEED}.`,
  })
  @Max(MAX_SPEED, {
    message: `La velocidad va de ${MIN_SPEED} a ${MAX_SPEED}.`,
  })
  speed: number;

  @ApiProperty({ example: 1 })
  @IsNumber({}, { message: 'El volumen debe ser un número.' })
  @Min(0, { message: 'El volumen va de 0 a 1.' })
  @Max(1, { message: 'El volumen va de 0 a 1.' })
  volume: number;

  @ApiProperty()
  @IsBoolean({ message: 'Indica si suena la campana antes de hablar.' })
  bell: boolean;

  @ApiProperty({ enum: VOICE_GENDERS })
  @IsIn(VOICE_GENDERS, { message: 'La voz es de mujer o de hombre.' })
  gender: VoiceGender;

  /** SPEC-53: manda sobre `gender`. Sin ella, la primera de ese género. */
  @ApiPropertyOptional({ enum: SPEAKER_IDS, nullable: true })
  @IsOptional()
  @IsIn(SPEAKER_IDS, { message: 'Esa voz no existe. Recarga la página.' })
  speaker?: string | null;

  @ApiProperty({ example: 'consultorio número {number}' })
  @IsString({ message: 'La frase del consultorio debe ser texto.' })
  @MaxLength(MAX_PHRASE, {
    message: `La frase admite hasta ${MAX_PHRASE} caracteres.`,
  })
  officePhrase: string;

  @ApiProperty({ example: {} })
  @IsObject({ message: 'Las frases por servicio no son válidas.' })
  officePhraseByService: Record<string, string>;

  @ApiProperty({ example: {} })
  @IsObject({ message: 'Cómo se dice cada consultorio no es válido.' })
  officeSaidAs: Record<string, string>;
}

/** Guardar: con la versión vista (como el resto de los ajustes). */
export class UpdateVoiceSettingsDto extends VoiceSettingsDto {
  @ApiProperty({ example: 3 })
  @IsInt({ message: 'Falta la versión de los ajustes que viste.' })
  @Min(1, { message: 'Falta la versión de los ajustes que viste.' })
  version: number;
}
