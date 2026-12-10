import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SettingsModule } from '../../settings/settings.module';
import { Ticket } from '../../tickets/entities/ticket.entity';
import { TicketsModule } from '../../tickets/tickets.module';
import { EndOfDayJob } from './end-of-day.job';
import { EndOfDayService } from './end-of-day.service';

/** Cierre de los turnos abiertos al terminar la jornada (SPEC-16). */
@Module({
  providers: [EndOfDayService, EndOfDayJob],
  imports: [TypeOrmModule.forFeature([Ticket]), TicketsModule, SettingsModule],
})
export class EndOfDayModule {}
