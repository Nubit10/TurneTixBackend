import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';

/** SPEC-27. Lee con el EntityManager: no tiene entidades propias. */
@Module({
  controllers: [HistoryController],
  providers: [HistoryService],
  imports: [AuthModule, SettingsModule],
  exports: [HistoryService],
})
export class HistoryModule {}
