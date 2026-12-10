import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { ScreenGroupProgram } from './entities/screen-group-program.entity';
import { ScreenGroupService } from './entities/screen-group-service.entity';
import { ScreenGroupSpecialty } from './entities/screen-group-specialty.entity';
import { ScreenGroup } from './entities/screen-group.entity';
import { ScreenPinCession } from './entities/screen-pin-cession.entity';
import { ScreenGroupFilterService } from './screen-group-filter.service';
import { ScreenGroupsController } from './screen-groups.controller';
import { ScreenGroupsService } from './screen-groups.service';

/**
 * Grupos de TV (SPEC-21). Lee los televisores por el EntityManager para no
 * depender de `ScreensModule`, que es quien importa este.
 */
@Module({
  controllers: [ScreenGroupsController],
  providers: [ScreenGroupsService, ScreenGroupFilterService],
  imports: [
    TypeOrmModule.forFeature([
      ScreenGroup,
      ScreenGroupService,
      ScreenGroupProgram,
      ScreenGroupSpecialty,
      ScreenPinCession,
    ]),
    AuthModule,
    AppointmentsModule,
    SettingsModule,
  ],
  exports: [TypeOrmModule, ScreenGroupsService, ScreenGroupFilterService],
})
export class ScreenGroupsModule {}
