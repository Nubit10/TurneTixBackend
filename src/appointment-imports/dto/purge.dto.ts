import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { DATE_FORMAT } from '../../appointments/dto/appointment-fields';

const INVALID_LIMIT = 'La fecha límite no es válida.';

export class PurgePreviewDto {
  @ApiPropertyOptional({
    example: '2026-06-08',
    description: 'Sin ella, hoy menos 6 meses.',
  })
  @IsOptional()
  @IsString({ message: INVALID_LIMIT })
  @Matches(DATE_FORMAT, { message: INVALID_LIMIT })
  before?: string;
}

export class PurgeDto {
  @ApiProperty({ example: '2026-06-08' })
  @IsString({ message: INVALID_LIMIT })
  @Matches(DATE_FORMAT, { message: INVALID_LIMIT })
  before: string;

  /** La fecha escrita a mano por el administrador: tiene que ser `before`. */
  @ApiProperty({ example: '2026-06-08' })
  @IsString({ message: 'Escribe la fecha límite para confirmar.' })
  @MaxLength(20, { message: 'Escribe la fecha límite para confirmar.' })
  confirmation: string;
}
