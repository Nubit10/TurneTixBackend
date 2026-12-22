import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { HistoryModule } from '../history/history.module';
import { StatisticsController } from './statistics.controller';
import { StatisticsService } from './statistics.service';

/** SPEC-29. Usa del Historial el negocio y el periodo. */
@Module({
  controllers: [StatisticsController],
  providers: [StatisticsService],
  imports: [AuthModule, HistoryModule],
})
export class StatisticsModule {}
