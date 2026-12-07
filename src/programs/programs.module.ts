import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { ServicesModule } from '../services/services.module';
import { Program } from './entities/program.entity';
import { ProgramsController } from './programs.controller';
import { ProgramsService } from './programs.service';

@Module({
  controllers: [ProgramsController],
  providers: [ProgramsService],
  imports: [
    TypeOrmModule.forFeature([Program]),
    AuthModule,
    ServicesModule,
    ProfessionalsModule,
  ],
  exports: [TypeOrmModule, ProgramsService],
})
export class ProgramsModule {}
