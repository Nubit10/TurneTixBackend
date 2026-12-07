import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { ON_CONFLICT } from '../../office-assignments/dto/office-move.dto';
import type { OnConflict } from '../../office-assignments/helpers/office-capacity';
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

  @ApiPropertyOptional({
    enum: ON_CONFLICT,
    description:
      'Tras un 409 por el cupo del consultorio: intercambiar, o mover igual (SPEC-09).',
  })
  @IsOptional()
  @IsIn(ON_CONFLICT, {
    message:
      'Indica qué hacer con el médico del consultorio: swap (intercambiar) o continue (moverlo igual).',
  })
  onConflict?: OnConflict;
}
