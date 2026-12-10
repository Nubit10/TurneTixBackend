import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { OfficeAssignmentsModule } from '../office-assignments/office-assignments.module';
import { Ticket } from './entities/ticket.entity';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';
import { UnrecordedClosesService } from './unrecorded-closes.service';

@Module({
  controllers: [TicketsController],
  providers: [TicketsService, UnrecordedClosesService],
  imports: [
    TypeOrmModule.forFeature([Ticket]),
    AuthModule,
    OfficeAssignmentsModule,
  ],
  exports: [TypeOrmModule, TicketsService, UnrecordedClosesService],
})
export class TicketsModule {}
