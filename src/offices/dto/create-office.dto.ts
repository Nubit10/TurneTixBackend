import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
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

  @ApiPropertyOptional({
    nullable: true,
    description: 'Número en pantalla a mano (1–999); null lo quita.',
  })
  @IsOptional()
  @IsInt({ message: 'El número debe ser un entero.' })
  @Min(1, { message: 'El número va de 1 a 999.' })
  @Max(999, { message: 'El número va de 1 a 999.' })
  number?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    format: 'uuid',
    description: 'SPEC-38: su sala; null = sin sala.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'La sala indicada no es válida.' })
  roomId?: string | null;

  /** SPEC-43. `null` o vacío lo quita. */
  @ApiPropertyOptional({
    nullable: true,
    example: 'Obstetricia',
    description:
      'El nombre que ve y oye el paciente en lugar del número; null = como siempre.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.trim().replace(/\s+/g, ' ') || null
      : value,
  )
  @IsOptional()
  @IsString({ message: 'El nombre en la pantalla debe ser texto.' })
  @MaxLength(40, {
    message: 'El nombre en la pantalla no puede superar 40 caracteres.',
  })
  @Matches(/\p{L}/u, {
    message: 'El nombre en la pantalla debe tener al menos una letra.',
  })
  screenName?: string | null;
}
