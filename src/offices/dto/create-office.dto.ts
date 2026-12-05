import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateOfficeDto {
  @ApiProperty({ example: 'CONS 01 - CONSULTA EXTERNA' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(3, { message: 'El nombre debe tener al menos 3 caracteres.' })
  @MaxLength(60, { message: 'El nombre no puede superar 60 caracteres.' })
  name: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Servicio del consultorio; null = sin servicio.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'El servicio indicado no es válido.' })
  serviceId?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: 'Activo debe ser verdadero o falso.' })
  isActive?: boolean;
}
