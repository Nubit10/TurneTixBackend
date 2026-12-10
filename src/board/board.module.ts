import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { BoardController } from './board.controller';
import { BoardService } from './board.service';

/** La cartelera (SPEC-19). Los televisores (SPEC-20) usarán `BoardService`. */
@Module({
  controllers: [BoardController],
  providers: [BoardService],
  imports: [AuthModule, AppointmentsModule, SettingsModule],
  exports: [BoardService],
})
export class BoardModule {}
