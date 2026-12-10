import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsString, MaxLength } from 'class-validator';

export class WritePinDto {
  @ApiProperty({ example: '482913' })
  @IsString({ message: 'Escribe el PIN.' })
  @MaxLength(20, { message: 'El PIN debe tener 6 dígitos, solo números.' })
  pin: string;
}

export class PinStateDto {
  @ApiProperty()
  @IsBoolean({ message: 'Indica si el PIN queda activo.' })
  isActive: boolean;
}

export class DoctorLoginDto {
  @ApiProperty({ example: 'hospital-chinu' })
  @IsString({ message: 'Escribe el código del negocio.' })
  @MaxLength(100, { message: 'El código del negocio no es válido.' })
  businessCode: string;

  @ApiProperty({ example: '482913' })
  @IsString({ message: 'Escribe tu PIN.' })
  @MaxLength(20, { message: 'PIN incorrecto.' })
  pin: string;
}
