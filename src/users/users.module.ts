import { Module } from '@nestjs/common';
import { AdmissionsModule } from '../admissions/admissions.module';
import { AuthModule } from '../auth/auth.module';
import { PlanLimitsModule } from '../plan-limits/plan-limits.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [UsersController],
  providers: [UsersService],
  imports: [AuthModule, AdmissionsModule, PlanLimitsModule],
  exports: [UsersService],
})
export class UsersModule {}
