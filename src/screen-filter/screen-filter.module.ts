import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module';
import { SettingsModule } from '../settings/settings.module';
import { ScreenFilterService } from './screen-filter.service';

/**
 * Qué muestra cada televisor (SPEC-30): la caché del filtro. Lee los
 * televisores por el EntityManager para no depender de `ScreensModule`.
 */
@Module({
  providers: [ScreenFilterService],
  imports: [AppointmentsModule, SettingsModule],
  exports: [ScreenFilterService],
})
export class ScreenFilterModule {}
