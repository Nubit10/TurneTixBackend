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
import { ImportFormat } from './entities/import-format.entity';
import { ImportCatalogService } from './import-catalog.service';
import { ImportFormatsController } from './import-formats.controller';
import { ImportFormatsService } from './import-formats.service';

@Module({
  controllers: [AppointmentImportsController, ImportFormatsController],
  providers: [
    AppointmentImportsService,
    ImportCatalogService,
    ImportFormatsService,
  ],
  imports: [
    TypeOrmModule.forFeature([
      AppointmentImport,
      ImportFormat,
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
