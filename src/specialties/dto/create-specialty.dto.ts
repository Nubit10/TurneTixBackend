import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { sanitizeNameTransform } from '../../common/helpers/catalog-name';

export class CreateSpecialtyDto {
  @ApiProperty({ example: 'Pediatría' })
  @Transform(sanitizeNameTransform)
  @IsString({ message: 'El nombre debe ser texto.' })
  @MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres.' })
  @MaxLength(60, { message: 'El nombre no puede pasar de 60 caracteres.' })
  name: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'El servicio indicado no es válido.' })
  serviceId: string;
}
