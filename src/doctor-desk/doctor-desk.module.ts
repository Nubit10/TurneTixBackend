import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { BoardModule } from '../board/board.module';
import { Appointment } from '../appointments/entities/appointment.entity';
import { DoctorAccessModule } from '../doctor-access/doctor-access.module';
import { SettingsModule } from '../settings/settings.module';
import { Ticket } from '../tickets/entities/ticket.entity';
import { TicketsModule } from '../tickets/tickets.module';
import { DoctorDeskController } from './doctor-desk.controller';
import { DoctorDeskService } from './doctor-desk.service';
import { TicketCallsService } from './ticket-calls.service';

/**
 * La pantalla del consultorio (SPEC-15). Módulo aparte: usa turnos, citas y
 * la sesión del médico, y la sesión ya depende de citas, que depende de turnos.
 */
@Module({
  controllers: [DoctorDeskController],
  providers: [DoctorDeskService, TicketCallsService],
  imports: [
    TypeOrmModule.forFeature([Ticket, Appointment]),
    TicketsModule,
    AppointmentsModule,
    BoardModule,
    DoctorAccessModule,
    SettingsModule,
  ],
})
export class DoctorDeskModule {}
