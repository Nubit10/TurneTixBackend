import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BusinessesController } from './businesses.controller';
import { BusinessesService } from './businesses.service';
import { Business } from './entities/business.entity';

@Module({
  controllers: [BusinessesController],
  providers: [BusinessesService],
  imports: [TypeOrmModule.forFeature([Business]), AuthModule],
  exports: [TypeOrmModule, BusinessesService],
})
export class BusinessesModule {}
