import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdmissionsModule } from '../admissions/admissions.module';
import { AuthModule } from '../auth/auth.module';
import { ScreensModule } from '../screens/screens.module';
import { Room } from './entities/room.entity';
import { DesksController } from './desks.controller';
import { RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';

/** Salas del negocio (SPEC-30); sus televisores, en `ScreensModule`. */
@Module({
  controllers: [RoomsController, DesksController],
  providers: [RoomsService],
  imports: [
    TypeOrmModule.forFeature([Room]),
    AuthModule,
    ScreensModule,
    AdmissionsModule,
  ],
})
export class RoomsModule {}
