import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { DoctorSessionController } from './doctor-session.controller';
import { DoctorSessionService } from './doctor-session.service';
import { ProfessionalPin } from './entities/professional-pin.entity';
import { ProfessionalSession } from './entities/professional-session.entity';
import { DoctorSessionGuard } from './guards/doctor-session.guard';
import { PinsController } from './pins.controller';
import { PinsService } from './pins.service';

@Module({
  controllers: [PinsController, DoctorSessionController],
  providers: [PinsService, DoctorSessionService, DoctorSessionGuard],
  imports: [
    TypeOrmModule.forFeature([ProfessionalPin, ProfessionalSession]),
    AuthModule,
    AppointmentsModule,
  ],
  exports: [TypeOrmModule, DoctorSessionService, DoctorSessionGuard],
})
export class DoctorAccessModule {}
