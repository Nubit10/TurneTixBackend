import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BoardModule } from '../board/board.module';
import { Ticket } from '../tickets/entities/ticket.entity';
import { TicketsModule } from '../tickets/tickets.module';
import { CounterController } from './counter.controller';
import { CounterService } from './counter.service';
import { WalkInController } from './walk-in.controller';

/** Ventanilla (SPEC-28): entregar turnos sin cita y llamarlos. */
@Module({
  controllers: [CounterController, WalkInController],
  providers: [CounterService],
  exports: [CounterService],
  imports: [
    TypeOrmModule.forFeature([Ticket]),
    AuthModule,
    TicketsModule,
    BoardModule,
  ],
})
export class CounterModule {}
