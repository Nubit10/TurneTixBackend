import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateProgramDto } from './create-program.dto';

/** Solo nombre y activo: el servicio no se cambia después de crear. */
export class UpdateProgramDto extends PartialType(
  OmitType(CreateProgramDto, ['serviceId'] as const),
) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Activo debe ser verdadero o falso.' })
  isActive?: boolean;
}
