import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateProfessionalDto } from './create-professional.dto';

/** `officeId: null` lo deja sin consultorio. */
export class UpdateProfessionalDto extends PartialType(CreateProfessionalDto) {
  @ApiPropertyOptional({
    description: 'La carga de citas no le cambia el consultorio.',
  })
  @IsOptional()
  @IsBoolean({ message: 'Consultorio fijo debe ser verdadero o falso.' })
  fixedOffice?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Activo debe ser verdadero o falso.' })
  isActive?: boolean;
}
