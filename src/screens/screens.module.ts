import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BoardModule } from '../board/board.module';
import { PlanLimitsModule } from '../plan-limits/plan-limits.module';
import { ScreenFilterModule } from '../screen-filter/screen-filter.module';
import { ScreenDevice } from './entities/screen-device.entity';
import { ScreenOffice } from './entities/screen-office.entity';
import { Screen } from './entities/screen.entity';
import { ScreenBoardController } from './screen-board.controller';
import { ScreenDevicesController } from './screen-devices.controller';
import { ScreenLinkController } from './screen-link.controller';
import { ScreenPairing } from './entities/screen-pairing.entity';
import { ScreenPairingController } from './screen-pairing.controller';
import { ScreenPairingService } from './screen-pairing.service';
import { ScreenLinkService } from './screen-link.service';
import { ScreensController } from './screens.controller';
import { ScreensService } from './screens.service';

/** Televisores (SPEC-20, 30, 31 y 38: varios aparatos por televisor). Sus salas, en `RoomsModule`. */
@Module({
  controllers: [
    ScreenPairingController,
    ScreensController,
    ScreenLinkController,
    ScreenBoardController,
    ScreenDevicesController,
  ],
  providers: [ScreensService, ScreenLinkService, ScreenPairingService],
  imports: [
    TypeOrmModule.forFeature([
      Screen,
      ScreenOffice,
      ScreenDevice,
      ScreenPairing,
    ]),
    AuthModule,
    BoardModule,
    ScreenFilterModule,
    PlanLimitsModule,
  ],
  exports: [TypeOrmModule, ScreensService, ScreenPairingService],
})
export class ScreensModule {}
