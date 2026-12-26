import { Module } from '@nestjs/common';
import { ScreenFilterService } from './screen-filter.service';

/**
 * Qué muestra cada televisor (SPEC-30): la caché del filtro. Lee los
 * televisores por el EntityManager para no depender de `ScreensModule`.
 */
@Module({
  providers: [ScreenFilterService],
  exports: [ScreenFilterService],
})
export class ScreenFilterModule {}
