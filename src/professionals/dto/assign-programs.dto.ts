import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsUUID } from 'class-validator';

/** El conjunto ENTERO: los que no vengan se le quitan. Vacío = consulta general. */
export class AssignProgramsDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray({ message: 'Los programas deben ser una lista.' })
  @ArrayMaxSize(50, {
    message: 'Son demasiados programas para un solo médico.',
  })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los programas elegidos ya no existe. Recarga la página.',
  })
  programIds: string[];
}

export class AssignSpecialtiesDto {
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray({ message: 'Las especialidades deben ser una lista.' })
  @ArrayMaxSize(50, {
    message: 'Son demasiadas especialidades para un solo médico.',
  })
  @IsUUID('all', {
    each: true,
    message:
      'Una de las especialidades elegidas ya no existe. Recarga la página.',
  })
  specialtyIds: string[];
}
