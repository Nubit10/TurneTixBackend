import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { PushKey } from './entities/push-key.entity';
import { PushSubscription } from './entities/push-subscription.entity';
import { PushController } from './push.controller';
import { PushService } from './push.service';

/** Avisos al celular y al computador del dueño (Web Push, SPEC-55). */
@Module({
  controllers: [PushController],
  providers: [PushService],
  imports: [TypeOrmModule.forFeature([PushKey, PushSubscription]), AuthModule],
  exports: [PushService],
})
export class PushModule {}
