import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ServicesModule } from '../services/services.module';
import { Office } from './entities/office.entity';
import { OfficesController } from './offices.controller';
import { OfficesService } from './offices.service';

@Module({
  controllers: [OfficesController],
  providers: [OfficesService],
  imports: [TypeOrmModule.forFeature([Office]), AuthModule, ServicesModule],
  exports: [TypeOrmModule, OfficesService],
})
export class OfficesModule {}
