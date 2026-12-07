import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Shift } from '../interfaces/shift';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateProfessionalDto {
  @ApiProperty({ example: 'Ana Gómez' })
  @Transform(trim)
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'Ingresa el nombre del profesional.' })
  @MaxLength(80, { message: 'El nombre no puede pasar de 80 caracteres.' })
  name: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Selecciona el servicio.' })
  serviceId: string;

  @ApiProperty({ enum: Shift, example: Shift.FULL_DAY })
  @IsEnum(Shift, {
    message: 'La jornada debe ser MORNING, AFTERNOON o FULL_DAY.',
  })
  shift: Shift;

  @ApiPropertyOptional({ description: '"Siempre día completo".' })
  @IsOptional()
  @IsBoolean({ message: 'Siempre día completo debe ser verdadero o falso.' })
  fixedShift?: boolean;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID('all', { message: 'El consultorio indicado no es válido.' })
  officeId?: string | null;
}
