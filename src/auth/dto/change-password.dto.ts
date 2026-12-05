import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty()
  @IsString({ message: 'La contraseña actual debe ser texto.' })
  @MinLength(1, { message: 'Escribe tu contraseña actual.' })
  currentPassword: string;

  @ApiProperty({ description: 'Entre 8 y 200 caracteres.' })
  @IsString({ message: 'La contraseña nueva debe ser texto.' })
  @MinLength(8, { message: 'La contraseña debe tener mínimo 8 caracteres.' })
  @MaxLength(200, { message: 'La contraseña es demasiado larga.' })
  newPassword: string;
}
