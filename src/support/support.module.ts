import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { DoctorAccessModule } from '../doctor-access/doctor-access.module';
import { DoctorSupportController } from './doctor-support.controller';
import { PushModule } from '../push/push.module';
import { SupportHours } from './entities/support-hours.entity';
import { SupportMessage } from './entities/support-message.entity';
import { SupportTicket } from './entities/support-ticket.entity';
import { PlatformSupportController } from './platform-support.controller';
import { SupportFilesJob } from './support-files.job';
import { SupportFilesService } from './support-files.service';
import { SupportHoursService } from './support-hours.service';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';

/** El soporte técnico: tickets entre cada usuario y el dueño (SPEC-55). */
@Module({
  controllers: [
    SupportController,
    DoctorSupportController,
    PlatformSupportController,
  ],
  providers: [
    SupportService,
    SupportHoursService,
    SupportFilesService,
    SupportFilesJob,
  ],
  imports: [
    TypeOrmModule.forFeature([SupportTicket, SupportMessage, SupportHours]),
    AuthModule,
    DoctorAccessModule,
    PushModule,
  ],
})
export class SupportModule {}
