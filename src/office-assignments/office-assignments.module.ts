import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { TemporaryOfficeAssignment } from './entities/temporary-office-assignment.entity';
import { OfficeAssignmentsController } from './office-assignments.controller';
import { OfficeAssignmentsService } from './office-assignments.service';

@Module({
  controllers: [OfficeAssignmentsController],
  providers: [OfficeAssignmentsService],
  imports: [TypeOrmModule.forFeature([TemporaryOfficeAssignment]), AuthModule],
  exports: [TypeOrmModule, OfficeAssignmentsService],
})
export class OfficeAssignmentsModule {}
