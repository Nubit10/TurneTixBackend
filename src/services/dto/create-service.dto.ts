import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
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
