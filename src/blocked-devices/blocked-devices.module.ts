import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BlockedDevicesController } from './blocked-devices.controller';
import { BlockedDevicesService } from './blocked-devices.service';
import { DeviceTrackerService } from './device-tracker.service';

/**
 * Equipos bloqueados por PIN (SPEC-17). Global: la entrada con PIN y el
 * login del personal apuntan en `DeviceTrackerService` sin importarlo (y sin
 * ciclo con `AuthModule`, que este módulo sí importa para `@RequireSection`).
 */
@Global()
@Module({
  controllers: [BlockedDevicesController],
  providers: [DeviceTrackerService, BlockedDevicesService],
  imports: [AuthModule],
  exports: [DeviceTrackerService],
})
export class BlockedDevicesModule {}
