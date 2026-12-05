import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { ListCatalogDto } from '../../services/dto/list-catalog.dto';

export class ListOfficesDto extends ListCatalogDto {
  @ApiPropertyOptional({
    description: 'Los de este servicio y los que no tienen servicio.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'El servicio indicado no es válido.' })
  serviceId?: string;
}
