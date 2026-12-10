import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  MAX_PENDING_CLOSES,
  type PendingCloseType,
} from '../../tickets/helpers/unrecorded-closes';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { STALE_SCREEN } from '../../tickets/helpers/calls';
import { TicketStatus } from '../../tickets/interfaces/ticket-status';
import { INVALID_DATE } from '../doctor-desk.service';

export class DeskQueryDto {
  @IsOptional()
  @IsString({ message: INVALID_DATE })
  date?: string;
}

/**
 * `openTicketId` es OBLIGATORIO (uuid o `null`): el turno que la pantalla cree
 * tener abierto. Sin él, la pantalla es vieja y se le pide recargar.
 */
export class RecallDto {
  @ValidateIf((o: RecallDto) => o.openTicketId !== null)
  @IsUUID('all', { message: STALE_SCREEN })
  openTicketId: string | null;
}

/** Un cierre que la cola del navegador aún no logró mandar (SPEC-17). */
export class PendingCloseDto {
  @IsUUID('all', { message: STALE_SCREEN })
  ticketId: string;

  @IsIn(['attended', 'absent'], { message: STALE_SCREEN })
  type: PendingCloseType;

  @IsString({ message: STALE_SCREEN })
  @MaxLength(40, { message: STALE_SCREEN })
  queuedAt: string;
}

export class CallDto extends RecallDto {
  /** El paciente para el que el médico confirmó llamar antes de hora o tardío. */
  @IsOptional()
  @IsUUID('all', { message: STALE_SCREEN })
  confirmedFor?: string;
}

/** "Siguiente" puede contar qué cierres tiene pendientes (SPEC-17, regla 15). */
export class NextDto extends CallDto {
  @IsOptional()
  @IsArray({ message: STALE_SCREEN })
  @ArrayMaxSize(MAX_PENDING_CLOSES, {
    message: `Demasiados cierres pendientes en un solo reporte (máximo ${MAX_PENDING_CLOSES}).`,
  })
  @ValidateNested({ each: true })
  @Type(() => PendingCloseDto)
  pendingCloses?: PendingCloseDto[];
}

export class RepeatDto {
  /** El conteo de llamados que veía la pantalla. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: STALE_SCREEN })
  @Min(0, { message: STALE_SCREEN })
  @Max(10_000, { message: STALE_SCREEN })
  timesCalledSeen?: number;
}

export class ConfirmCloseDto {
  @IsIn([TicketStatus.ATTENDED, TicketStatus.ABSENT], {
    message: 'Elige si el paciente vino o no vino.',
  })
  result: TicketStatus.ATTENDED | TicketStatus.ABSENT;
}
