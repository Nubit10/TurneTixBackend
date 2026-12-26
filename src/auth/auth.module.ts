import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule, JwtModuleOptions } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Business } from '../businesses/entities/business.entity';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RevokedSession } from './entities/revoked-session.entity';
import { UserSite } from './entities/user-site.entity';
import { UserAdmissionRoom } from './entities/user-admission-room.entity';
import { UserReferralOffice } from './entities/user-referral-office.entity';
import { User } from './entities/user.entity';
import { SessionTokenService } from './session-token.service';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, SessionTokenService],
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([
      User,
      UserReferralOffice,
      UserAdmissionRoom,
      UserSite,
      RevokedSession,
      Business,
    ]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService): JwtModuleOptions => ({
        secret: configService.getOrThrow<string>('JWT_SECRET'),
        signOptions: { algorithm: 'HS256' },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  exports: [
    AuthService,
    TypeOrmModule,
    JwtStrategy,
    PassportModule,
    JwtModule,
    SessionTokenService,
  ],
})
export class AuthModule {}
