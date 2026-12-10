import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeController } from './realtime.controller';
import { RealtimeService } from './realtime.service';

/**
 * Tiempo real (SPEC-18). Global: cualquier módulo publica sin importarlo y
 * sin ciclos (este solo importa `AuthModule` para `@Auth`).
 */
@Global()
@Module({
  controllers: [RealtimeController],
  providers: [RealtimeService],
  imports: [AuthModule],
  exports: [RealtimeService],
})
export class RealtimeModule {}
