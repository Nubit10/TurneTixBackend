import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationDto } from '../../common/dtos/pagination.dto';
import { SupportStatus } from '../interfaces/support-status';

/** Quien pide ayuda: los suyos o, el administrador, los de su institución. */
export class ListMySupportTicketsDto extends PaginationDto {
  @IsOptional()
  @IsIn(['mine', 'all'], { message: 'El alcance debe ser mine o all.' })
  scope?: 'mine' | 'all';
}

/** El dueño: los de todas las instituciones. */
export class ListSupportTicketsDto extends PaginationDto {
  @IsOptional()
  @IsEnum(SupportStatus, { message: 'El estado debe ser OPEN o CLOSED.' })
  status?: SupportStatus;

  /** Institución, municipio, persona o número del ticket. */
  @IsOptional()
  @IsString({ message: 'La búsqueda debe ser texto.' })
  @MaxLength(80, { message: 'La búsqueda no puede superar 80 caracteres.' })
  q?: string;
}
