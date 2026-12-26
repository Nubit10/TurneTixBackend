import { ApiProperty, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NAME_MAX } from '../../screen-filter/helpers/coverage';
import { trimName } from '../../screens/dto/screen.dto';
import { FLOOR_MAX, IsFloor } from '../helpers/floor';
import { MAX_ROOMS } from '../helpers/room';

export class CreateRoomDto {
  @ApiProperty({ example: 'Sala de espera Odontología' })
  @Transform(trimName)
  @IsString({ message: 'Escribe el nombre de la sala.' })
  @MinLength(1, { message: 'El nombre no puede quedar vacío.' })
  @MaxLength(NAME_MAX, {
    message: `El nombre no puede pasar de ${NAME_MAX} caracteres.`,
  })
  name: string;

  @ApiProperty({ example: 1, minimum: 1, maximum: FLOOR_MAX })
  @IsFloor()
  floor: number;
}

/** Al menos uno (lo comprueba el servicio). */
export class UpdateRoomDto extends PartialType(CreateRoomDto, {
  skipNullProperties: false,
}) {}

export class RoomOrderDto {
  @ApiProperty({ type: [String], description: 'Todas las salas, en orden' })
  @IsArray({ message: 'Indica la lista de salas.' })
  @ArrayMaxSize(MAX_ROOMS, { message: 'Demasiadas salas.' })
  @IsUUID('all', { each: true, message: 'Una de las salas no es válida.' })
  roomIds: string[];
}
