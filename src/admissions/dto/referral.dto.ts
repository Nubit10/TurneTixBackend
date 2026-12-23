import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID } from 'class-validator';

/** `POST /admissions/tickets/:id/refer` (SPEC-41). */
export class ReferDto {
  @ApiProperty({ format: 'uuid', description: 'El consultorio al que va' })
  @IsUUID('all', { message: 'Elige el consultorio.' })
  officeId: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'El médico, si en ese consultorio hay varios hoy',
  })
  @IsOptional()
  @IsUUID('all', { message: 'El médico elegido no es válido.' })
  professionalId?: string;

  @ApiPropertyOptional({
    description:
      'true = enviarla aunque ya esté en la fila de ese médico o tenga cita con él',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si se envía de todas formas.' })
  confirmDuplicate?: boolean;

  @ApiPropertyOptional({
    description:
      'SPEC-48: true = registrar la llegada de su cita de hoy con ese médico, en vez de enviarla sin cita',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si se registra la llegada de su cita.' })
  withAppointment?: boolean;

  @ApiPropertyOptional({
    description: 'true = enviarla aunque el médico no parezca estar hoy',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si se envía de todas formas.' })
  confirmNotHere?: boolean;
}

/** `POST /admissions/direct`: registrar y enviar, sin llamar por el televisor. */
export class DirectReferralDto extends ReferDto {
  @ApiProperty({ format: 'uuid', description: 'La ventanilla que atiende' })
  @IsUUID('all', { message: 'Elige tu ventanilla.' })
  deskId: string;

  @ApiProperty({ example: 'Juan' })
  @IsString({ message: 'Escribe el nombre.' })
  firstName: string;

  @ApiProperty({ example: 'Pérez' })
  @IsString({ message: 'Escribe el apellido.' })
  lastName: string;
}
