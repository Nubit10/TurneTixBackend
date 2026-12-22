import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { BoardModule } from '../board/board.module';
import { TicketsModule } from '../tickets/tickets.module';
import { AdmissionsController } from './admissions.controller';
import { AdmissionsService } from './admissions.service';
import { DesksService } from './desks.service';
import { ReferralsService } from './referrals.service';

/**
 * Admisiones (SPEC-36): registrar personas por nombre y llamarlas desde los
 * ventanillas de las salas (sus rutas viven en `RoomsModule`); enviarlas a la
 * fila de un médico, SPEC-41.
 */
@Module({
  controllers: [AdmissionsController],
  providers: [AdmissionsService, DesksService, ReferralsService],
  exports: [DesksService],
  imports: [AuthModule, TicketsModule, BoardModule, AppointmentsModule],
})
export class AdmissionsModule {}
