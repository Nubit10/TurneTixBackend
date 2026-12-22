import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class PinStateDto {
  @ApiProperty()
  @IsBoolean({ message: 'Indica si el PIN queda activo.' })
  isActive: boolean;
}

/** SPEC-37: solo el PIN; el código del negocio, solo para un PIN viejo (D2). */
export class DoctorLoginDto {
  @ApiPropertyOptional({
    example: 'hospital-chinu',
    description: 'Solo para PIN viejos de 6 dígitos durante la transición',
  })
  @IsOptional()
  @IsString({ message: 'El código del negocio no es válido.' })
  @MaxLength(100, { message: 'El código del negocio no es válido.' })
  businessCode?: string;

  @ApiProperty({ example: 'JPG-482193' })
  @IsString({ message: 'Escribe tu PIN.' })
  @MaxLength(40, { message: 'PIN incorrecto.' })
  pin: string;
}
