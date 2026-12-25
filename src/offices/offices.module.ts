import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { PlanLimitsModule } from '../plan-limits/plan-limits.module';
import { ServicesModule } from '../services/services.module';
import { OfficeAlias } from './entities/office-alias.entity';
import { Office } from './entities/office.entity';
import { OfficesController } from './offices.controller';
import { OfficesService } from './offices.service';

@Module({
  controllers: [OfficesController],
  providers: [OfficesService],
  imports: [
    TypeOrmModule.forFeature([Office, OfficeAlias]),
    AuthModule,
    ServicesModule,
    PlanLimitsModule,
  ],
  exports: [TypeOrmModule, OfficesService],
})
export class OfficesModule {}
