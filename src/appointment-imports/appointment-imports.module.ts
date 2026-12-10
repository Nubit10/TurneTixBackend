import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { Appointment } from '../appointments/entities/appointment.entity';
import { AuthModule } from '../auth/auth.module';
import { OfficeAlias } from '../offices/entities/office-alias.entity';
import { Office } from '../offices/entities/office.entity';
import { Professional } from '../professionals/entities/professional.entity';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { Service } from '../services/entities/service.entity';
import { TicketsModule } from '../tickets/tickets.module';
import { AppointmentImportsController } from './appointment-imports.controller';
import { AppointmentImportsService } from './appointment-imports.service';
import { AppointmentImport } from './entities/appointment-import.entity';
import { ImportCatalogService } from './import-catalog.service';

@Module({
  controllers: [AppointmentImportsController],
  providers: [AppointmentImportsService, ImportCatalogService],
  imports: [
    TypeOrmModule.forFeature([
      AppointmentImport,
      Appointment,
      Service,
      Office,
      OfficeAlias,
      Professional,
    ]),
    AuthModule,
    AppointmentsModule,
    ProfessionalsModule,
    TicketsModule,
  ],
})
export class AppointmentImportsModule {}
