import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { ServicesModule } from '../services/services.module';
import { Specialty } from './entities/specialty.entity';
import { SpecialtiesController } from './specialties.controller';
import { SpecialtiesService } from './specialties.service';

@Module({
  controllers: [SpecialtiesController],
  providers: [SpecialtiesService],
  imports: [
    TypeOrmModule.forFeature([Specialty]),
    AuthModule,
    ServicesModule,
    ProfessionalsModule,
  ],
  exports: [TypeOrmModule, SpecialtiesService],
})
export class SpecialtiesModule {}
