import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, Matches, ValidateIf } from 'class-validator';

/** `PUT /integration-connector/professional-links` (SPEC-40, D2). */
export class ProfessionalLinkDto {
  @ApiProperty({ example: '123', description: 'idUsuario de Salud Plus' })
  @IsString({ message: 'Indica el médico de Salud Plus (su idUsuario).' })
  @Matches(/^\d{1,12}$/, {
    message: 'El idUsuario de Salud Plus es un número.',
  })
  externalUserId: string;

  @ApiProperty({
    nullable: true,
    description: 'El médico de DigiTurno; null lo desenlaza.',
  })
  @ValidateIf((_, v) => v !== null)
  @IsUUID('all', { message: 'Elige el médico que corresponde.' })
  professionalId: string | null;
}
