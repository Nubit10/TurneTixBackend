import { PartialType } from '@nestjs/swagger';
import { CreateOfficeDto } from './create-office.dto';

/** Lo que no viene no se toca. */
export class UpdateOfficeDto extends PartialType(CreateOfficeDto) {}
