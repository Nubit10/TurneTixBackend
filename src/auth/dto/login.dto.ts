import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** El personal entra solo con usuario y contraseña (SPEC-02 v3). */
export class LoginDto {
  @ApiProperty({ example: 'admin' })
  @IsString({ message: 'El usuario debe ser texto.' })
  @MinLength(1, { message: 'El usuario es obligatorio.' })
  @MaxLength(40, { message: 'El usuario es demasiado largo.' })
  username: string;

  @ApiProperty({ example: 'Clave1234' })
  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(1, { message: 'La contraseña es obligatoria.' })
  @MaxLength(200, { message: 'La contraseña es demasiado larga.' })
  password: string;
}
