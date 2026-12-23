import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
} from 'class-validator';
import { STALE_SCREEN } from '../../tickets/helpers/calls';

const SERVICE = 'Debes indicar el servicio.';
const COUNTER = 'Debes indicar el punto de atención.';

/**
 * `POST /walk-in-tickets`. El nombre y el apellido son obligatorios (SPEC-42):
 * es como se llama a la persona. Su forma se revisa en el servicio.
 */
export class IssueTicketDto {
  @IsUUID('all', { message: SERVICE })
  serviceId: string;

  @ApiProperty({ example: 'Ana' })
  @IsString({ message: 'Escribe el nombre.' })
  firstName: string;

  @ApiProperty({ example: 'Pérez' })
  @IsString({ message: 'Escribe el apellido.' })
  lastName: string;

  @ApiPropertyOptional({
    description: 'true = registrarla aunque ya esté en esa fila hoy',
  })
  @IsOptional()
  @IsBoolean({ message: 'Indica si se registra de todas formas.' })
  confirmDuplicate?: boolean;
}

/** `GET /counter`. */
export class CounterQueryDto {
  @IsUUID('all', { message: SERVICE })
  serviceId: string;

  @IsUUID('all', { message: COUNTER })
  officeId: string;
}

/**
 * `POST /counter/next`. `openTicketId` es OBLIGATORIO (uuid o `null`): el
 * turno que la pantalla cree tener abierto en esa ventanilla.
 */
export class CounterNextDto extends CounterQueryDto {
  @ValidateIf((o: CounterNextDto) => o.openTicketId !== null)
  @IsUUID('all', { message: STALE_SCREEN })
  openTicketId: string | null;
}

/** `POST /counter/tickets/:id/repeat`: el conteo que veía la pantalla. */
export class CounterRepeatDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'El conteo de llamados no es válido.' })
  @Min(0, { message: 'El conteo de llamados no es válido.' })
  timesCalledSeen?: number;
}
