import { IntersectionType } from '@nestjs/swagger';
import { ListByServiceDto } from '../../common/dtos/list-by-service.dto';
import { OptionalDayDto } from '../../office-assignments/dto/office-move.dto';
import { ListCatalogDto } from '../../services/dto/list-catalog.dto';

/**
 * `?serviceId=` y `?all=true` (inactivos, solo con la sección `professionals`).
 * `?date=` suma a cada médico su `dayOffice` (SPEC-09).
 */
export class ListProfessionalsDto extends IntersectionType(
  IntersectionType(ListByServiceDto, ListCatalogDto),
  OptionalDayDto,
) {}
