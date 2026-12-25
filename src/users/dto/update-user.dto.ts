import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { CreateUserDto } from './create-user.dto';

export class UpdateUserDto extends PartialType(CreateUserDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'El estado debe ser verdadero o falso.' })
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'SPEC-54: la contraseña de ahora. Obligatoria cuando alguien cambia la suya; para otra cuenta no va.',
  })
  @IsOptional()
  @IsString({ message: 'La contraseña actual debe ser texto.' })
  @MaxLength(200, { message: 'La contraseña actual es demasiado larga.' })
  currentPassword?: string;
}
