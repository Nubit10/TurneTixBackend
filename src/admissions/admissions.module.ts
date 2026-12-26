import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { BoardModule } from '../board/board.module';
import { TicketsModule } from '../tickets/tickets.module';
import { AdmissionsController } from './admissions.controller';
import { AdmissionsService } from './admissions.service';
import { DeskFunctionsController } from './desk-functions.controller';
import { DeskFunctionsService } from './desk-functions.service';
import { DesksService } from './desks.service';
import { DeskFunction } from './entities/desk-function.entity';
import { OfficeFunction } from './entities/office-function.entity';
import { ReferralsService } from './referrals.service';

/**
 * Admisiones (SPEC-36): registrar personas por nombre y llamarlas desde los
 * ventanillas de las salas (sus rutas viven en `RoomsModule`); enviarlas a la
 * fila de un médico, SPEC-41.
 */
@Module({
  controllers: [AdmissionsController, DeskFunctionsController],
  providers: [
    AdmissionsService,
    DesksService,
    DeskFunctionsService,
    ReferralsService,
  ],
  exports: [DesksService],
  imports: [
    TypeOrmModule.forFeature([DeskFunction, OfficeFunction]),
    AuthModule,
    TicketsModule,
    BoardModule,
    AppointmentsModule,
  ],
})
export class AdmissionsModule {}
