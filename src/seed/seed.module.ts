import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BusinessesModule } from '../businesses/businesses.module';
import { SeedService } from './seed.service';

@Module({
  providers: [SeedService],
  imports: [AuthModule, BusinessesModule],
})
export class SeedModule {}
