import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { HistoryModule } from '../history/history.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** SPEC-27. Usa del Historial el periodo, los rellamados y la auditoría. */
@Module({
  controllers: [ReportsController],
  providers: [ReportsService],
  imports: [AuthModule, HistoryModule],
})
export class ReportsModule {}
