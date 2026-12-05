import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { QueueMode } from '../interfaces/queue-mode';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateServiceDto {
  @ApiProperty({ example: 'Odontología' })
  @Transform(trim)
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(60, { message: 'El nombre no puede superar 60 caracteres.' })
  name: string;

  @ApiProperty({ example: 'O', description: '1 a 3 letras.' })
  @Transform(trim)
  @IsString({ message: 'El prefijo debe ser texto.' })
  @MinLength(1, { message: 'El prefijo es obligatorio.' })
  @MaxLength(3, { message: 'El prefijo no puede pasar de 3 letras.' })
  @Matches(/^[A-Za-z]+$/, { message: 'El prefijo solo admite letras.' })
  prefix: string;

  @ApiProperty({ enum: QueueMode, example: QueueMode.BY_PROFESSIONAL })
  @IsEnum(QueueMode, {
    message: 'El modo de fila debe ser SHARED o BY_PROFESSIONAL.',
  })
  queueMode: QueueMode;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: 'Activo debe ser verdadero o falso.' })
  isActive?: boolean;
}
