import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SupportService } from './support.service';

/** De madrugada: borra del disco los archivos que ya no son de ningún ticket (SPEC-55, regla 8). */
@Injectable()
export class SupportFilesJob {
  private readonly logger = new Logger(SupportFilesJob.name);

  constructor(private readonly support: SupportService) {}

  @Cron('0 20 3 * * *')
  async sweep() {
    try {
      const removed = await this.support.sweepFiles();
      if (removed)
        this.logger.log(`Archivos de soporte sin ticket borrados: ${removed}.`);
    } catch (error) {
      this.logger.error(
        'No se pudieron revisar los archivos de soporte; se intenta mañana.',
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
