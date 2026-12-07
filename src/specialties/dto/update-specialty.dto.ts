import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateSpecialtyDto } from './create-specialty.dto';

/** Solo nombre y activo: el servicio no se cambia después de crear. */
export class UpdateSpecialtyDto extends PartialType(
  OmitType(CreateSpecialtyDto, ['serviceId'] as const),
) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Activo debe ser verdadero o falso.' })
  isActive?: boolean;
}
