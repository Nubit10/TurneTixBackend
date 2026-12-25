import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { BoardModule } from './board/board.module';
import { BlockedDevicesModule } from './blocked-devices/blocked-devices.module';
import { RealtimeModule } from './realtime/realtime.module';
import { BusinessesModule } from './businesses/businesses.module';
import { DoctorAccessModule } from './doctor-access/doctor-access.module';
import { DoctorDeskModule } from './doctor-desk/doctor-desk.module';
import { EndOfDayModule } from './jobs/end-of-day/end-of-day.module';
import { CommonModule } from './common/common.module';
import { databaseLimits, databaseSsl } from './common/helpers/startup';
import { SecurityModule } from './security/security.module';
import { ScreensModule } from './screens/screens.module';
import { RoomsModule } from './rooms/rooms.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { VoiceEngineModule, VoiceModule } from './voice/voice.module';
import { SeedModule } from './seed/seed.module';
import { UsersModule } from './users/users.module';
import { ServicesModule } from './services/services.module';
import { OfficesModule } from './offices/offices.module';
import { ProfessionalsModule } from './professionals/professionals.module';
import { ProgramsModule } from './programs/programs.module';
import { AppointmentImportsModule } from './appointment-imports/appointment-imports.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { OfficeAssignmentsModule } from './office-assignments/office-assignments.module';
import { BrandModule } from './brand/brand.module';
import { MediaModule } from './media/media.module';
import { SettingsModule } from './settings/settings.module';
import { SpecialtiesModule } from './specialties/specialties.module';
import { TicketsModule } from './tickets/tickets.module';
import { TvLiteModule } from './tv-lite/tv-lite.module';

import { HistoryModule } from './history/history.module';
import { ReportsModule } from './reports/reports.module';
import { CounterModule } from './counter/counter.module';
import { StatisticsModule } from './statistics/statistics.module';
import { SupportModule } from './support/support.module';
import { PlatformModule } from './platform/platform.module';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),

    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const stage = configService.get<string>('STAGE');
        const read = (name: string) => configService.get<string>(name);
        return {
          type: 'postgres',
          host: configService.get<string>('DB_HOST'),
          port: +(configService.get<string>('DB_PORT') ?? 5432),
          database: configService.get<string>('DB_NAME'),
          username: configService.get<string>('DB_USERNAME'),
          password: configService.get<string>('DB_PASSWORD'),
          autoLoadEntities: true,
          synchronize: stage === 'dev',
          ssl: databaseSsl(read),
          extra: databaseLimits(read),
        };
      },
    }),

    CommonModule,
    SecurityModule,
    AuthModule,
    BlockedDevicesModule,
    BoardModule,
    ScreensModule,
    RoomsModule,
    IntegrationsModule,
    VoiceEngineModule,
    VoiceModule,
    MediaModule,
    BrandModule,
    RealtimeModule,
    BusinessesModule,
    UsersModule,
    SeedModule,
    ServicesModule,
    OfficesModule,
    ProgramsModule,
    SpecialtiesModule,
    ProfessionalsModule,
    OfficeAssignmentsModule,
    SettingsModule,
    AppointmentsModule,
    AppointmentImportsModule,
    TicketsModule,
    TvLiteModule,
    DoctorAccessModule,
    DoctorDeskModule,
    EndOfDayModule,
    HistoryModule,
    ReportsModule,
    CounterModule,
    StatisticsModule,
    SupportModule,
    PlatformModule,
  ],
})
export class AppModule {}
