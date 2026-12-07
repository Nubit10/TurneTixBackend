import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module';
import { BusinessesModule } from './businesses/businesses.module';
import { CommonModule } from './common/common.module';
import { SecurityModule } from './security/security.module';
import { SeedModule } from './seed/seed.module';
import { UsersModule } from './users/users.module';
import { ServicesModule } from './services/services.module';
import { OfficesModule } from './offices/offices.module';
import { ProfessionalsModule } from './professionals/professionals.module';
import { ProgramsModule } from './programs/programs.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { OfficeAssignmentsModule } from './office-assignments/office-assignments.module';
import { SettingsModule } from './settings/settings.module';
import { SpecialtiesModule } from './specialties/specialties.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const stage = configService.get<string>('STAGE');
        return {
          type: 'postgres',
          host: configService.get<string>('DB_HOST'),
          port: +(configService.get<string>('DB_PORT') ?? 5432),
          database: configService.get<string>('DB_NAME'),
          username: configService.get<string>('DB_USERNAME'),
          password: configService.get<string>('DB_PASSWORD'),
          autoLoadEntities: true,
          synchronize: stage === 'dev',
          ssl: stage === 'prod' ? { rejectUnauthorized: false } : false,
        };
      },
    }),

    CommonModule,
    SecurityModule,
    AuthModule,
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
  ],
})
export class AppModule {}
