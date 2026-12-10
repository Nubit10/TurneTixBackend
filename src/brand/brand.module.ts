import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Business } from '../businesses/entities/business.entity';
import { ScreensModule } from '../screens/screens.module';
import { BrandController } from './brand.controller';
import { BrandService } from './brand.service';
import { BusinessLogo } from './entities/business-logo.entity';

/** El logo del negocio (SPEC-24). */
@Module({
  imports: [
    TypeOrmModule.forFeature([BusinessLogo, Business]),
    AuthModule,
    ScreensModule,
  ],
  controllers: [BrandController],
  providers: [BrandService],
})
export class BrandModule {}
