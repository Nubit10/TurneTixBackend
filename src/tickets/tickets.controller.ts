import {
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { TicketsService } from './tickets.service';
import { UnrecordedClosesService } from './unrecorded-closes.service';

@ApiTags('Tickets')
@Controller('tickets')
export class TicketsController {
  constructor(
    private readonly ticketsService: TicketsService,
    private readonly unrecordedCloses: UnrecordedClosesService,
  ) {}

  /** Los turnos de hoy, para "Turnos en curso" (SPEC-45). */
  @Get('today')
  @Header('Cache-Control', 'no-store')
  @RequireSection('tickets')
  today(@GetUser() user: AuthenticatedUser) {
    return this.ticketsService.today(user);
  }

  /** Cierres del consultorio sin red que llevan 10 min sin llegar (SPEC-17). */
  @Get('unrecorded-closes')
  @Header('Cache-Control', 'no-store')
  @RequireSection('tickets')
  notices(@GetUser('businessId') businessId: string) {
    return this.unrecordedCloses.notices(businessId);
  }

  /** Ya se revisó: sale del panel. */
  @Delete('unrecorded-closes/:ticketId')
  @RequireSection('tickets')
  dismiss(
    @GetUser('businessId') businessId: string,
    @Param('ticketId', ParseUUIDPipe) ticketId: string,
  ) {
    return this.unrecordedCloses.dismiss(businessId, ticketId);
  }

  /** El comprobante para dictarle al paciente (también tras recargar). */
  @Get(':id/receipt')
  @RequireSection('arrivals', 'appointments', 'agenda', 'walk-in')
  receipt(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ticketsService.receiptFor(user, id);
  }
}
