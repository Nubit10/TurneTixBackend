import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { OfficesModule } from '../offices/offices.module';
import { ServicesModule } from '../services/services.module';
import { ProfessionalProgram } from './entities/professional-program.entity';
import { ProfessionalSpecialty } from './entities/professional-specialty.entity';
import { Professional } from './entities/professional.entity';
import { ProfessionalsController } from './professionals.controller';
import { ProfessionalsService } from './professionals.service';

@Module({
  controllers: [ProfessionalsController],
  providers: [ProfessionalsService],
  imports: [
    TypeOrmModule.forFeature([
      Professional,
      ProfessionalProgram,
      ProfessionalSpecialty,
    ]),
    AuthModule,
    ServicesModule,
    OfficesModule,
  ],
  exports: [TypeOrmModule, ProfessionalsService],
})
export class ProfessionalsModule {}
