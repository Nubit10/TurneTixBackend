import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { OfficeAssignmentsModule } from '../office-assignments/office-assignments.module';
import { SettingsModule } from '../settings/settings.module';
import { TicketsModule } from '../tickets/tickets.module';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { Appointment } from './entities/appointment.entity';

@Module({
  controllers: [AppointmentsController],
  providers: [AppointmentsService],
  imports: [
    TypeOrmModule.forFeature([Appointment]),
    AuthModule,
    SettingsModule,
    OfficeAssignmentsModule,
    TicketsModule,
  ],
  exports: [TypeOrmModule, AppointmentsService],
})
export class AppointmentsModule {}
