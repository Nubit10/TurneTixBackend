import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** "Probar": un usuario y contraseña del sistema del negocio. No se guardan. */
export class TestLoginDto {
  @ApiProperty({ example: 'ana.perez' })
  @IsString({ message: 'El usuario debe ser texto.' })
  @MinLength(1, { message: 'Escribe el usuario de prueba.' })
  @MaxLength(200, { message: 'El usuario es demasiado largo.' })
  username: string;

  @ApiProperty()
  @IsString({ message: 'La contraseña debe ser texto.' })
  @MinLength(1, { message: 'Escribe la contraseña de prueba.' })
  @MaxLength(200, { message: 'La contraseña es demasiado larga.' })
  password: string;
}
