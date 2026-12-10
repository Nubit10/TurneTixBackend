import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { OfficeAssignmentsModule } from '../office-assignments/office-assignments.module';
import { OfficesModule } from '../offices/offices.module';
import { ServicesModule } from '../services/services.module';
import { SettingsModule } from '../settings/settings.module';
import { ProfessionalProgram } from './entities/professional-program.entity';
import { ProfessionalSpecialty } from './entities/professional-specialty.entity';
import { Professional } from './entities/professional.entity';
import { ProfessionalsController } from './professionals.controller';
import { ProfessionalsService } from './professionals.service';
import { UsualShiftsService } from './usual-shifts.service';

@Module({
  controllers: [ProfessionalsController],
  providers: [ProfessionalsService, UsualShiftsService],
  imports: [
    TypeOrmModule.forFeature([
      Professional,
      ProfessionalProgram,
      ProfessionalSpecialty,
    ]),
    AuthModule,
    ServicesModule,
    OfficesModule,
    OfficeAssignmentsModule,
    AppointmentsModule,
    SettingsModule,
  ],
  exports: [TypeOrmModule, ProfessionalsService, UsualShiftsService],
})
export class ProfessionalsModule {}
