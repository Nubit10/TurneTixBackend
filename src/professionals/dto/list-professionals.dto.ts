import { IntersectionType } from '@nestjs/swagger';
import { ListByServiceDto } from '../../common/dtos/list-by-service.dto';
import { ListCatalogDto } from '../../services/dto/list-catalog.dto';

/** `?serviceId=` y `?all=true` (inactivos, solo con la sección `professionals`). */
export class ListProfessionalsDto extends IntersectionType(
  ListByServiceDto,
  ListCatalogDto,
) {}
