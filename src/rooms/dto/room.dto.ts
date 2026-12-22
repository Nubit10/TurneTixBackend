import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NAME_MAX } from '../../screen-filter/helpers/coverage';
import { trimName } from '../../screens/dto/screen.dto';
import { FLOOR_MAX, MAX_ROOMS } from '../helpers/room';

/** "" o solo espacios = sin piso (null). */
const floorValue = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const clean = value.trim().replace(/\s+/g, ' ');
  return clean === '' ? null : clean;
};

export class CreateRoomDto {
  @ApiProperty({ example: 'Sala de espera Odontología' })
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre de la sala.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name: string;

  @ApiPropertyOptional({
    example: 'Piso 1',
    nullable: true,
    description: 'Texto libre; null o "" = sin piso',
  })
  @IsOptional()
  @Transform(floorValue)
  @IsString({ message: 'El piso debe ser texto.' })
  @MaxLength(FLOOR_MAX, {
    message: `El piso no puede pasar de ${FLOOR_MAX} caracteres.`,
  })
  floor?: string | null;
}

/** Al menos uno (lo comprueba el servicio). */
export class UpdateRoomDto {
  @ApiPropertyOptional({ example: 'Sala de espera Odontología' })
  @IsOptional()
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre de la sala.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name?: string;

  @ApiPropertyOptional({ example: 'Piso 2', nullable: true })
  @IsOptional()
  @Transform(floorValue)
  @IsString({ message: 'El piso debe ser texto.' })
  @MaxLength(FLOOR_MAX, {
    message: `El piso no puede pasar de ${FLOOR_MAX} caracteres.`,
  })
  floor?: string | null;
}

export class RoomOrderDto {
  @ApiProperty({ type: [String], description: 'Todas las salas, en orden' })
  @IsArray({ message: 'Indica la lista de salas.' })
  @ArrayMaxSize(MAX_ROOMS, { message: 'Demasiadas salas.' })
  @IsUUID('all', { each: true, message: 'Una de las salas no es válida.' })
  roomIds: string[];
}

export class ScreenOrderDto {
  @ApiProperty({
    type: [String],
    description: 'Todos sus televisores, en orden',
  })
  @IsArray({ message: 'Indica la lista de televisores.' })
  @ArrayMaxSize(300, { message: 'Demasiados televisores.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los televisores no es válido.',
  })
  screenIds: string[];
}

/** SPEC-38: los consultorios de la sala (los demás que tenía quedan sin sala). */
export class RoomOfficesDto {
  @ApiProperty({
    type: [String],
    description: 'Todos los consultorios de la sala',
  })
  @IsArray({ message: 'Indica la lista de consultorios.' })
  @ArrayMaxSize(300, { message: 'Demasiados consultorios.' })
  @IsUUID('all', {
    each: true,
    message: 'Uno de los consultorios no es válido.',
  })
  officeIds: string[];
}
