import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

/** `?serviceId=` para filtrar un catálogo por servicio. */
export class ListByServiceDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'El servicio indicado no es válido.' })
  serviceId?: string;
}
