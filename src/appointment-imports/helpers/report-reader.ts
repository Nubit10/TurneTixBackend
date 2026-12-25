import { Logger } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { type FormatChoice, onlyError, readReportFile } from './report-file';
import type { ReportRead } from './report-row';

const READ_MS = 20_000;
const MAX_MEMORY_MB = 512;
/** En las pruebas no hay `.js`: se lee en el mismo hilo. */
const WORKER = join(__dirname, 'report-file.worker.js');

export const TOO_HEAVY =
  'El archivo es demasiado pesado para leerlo de una vez. Súbelo por días, o exporta el reporte como XML.';

const logger = new Logger('LectorDeReportes');

/**
 * Lee el archivo en un hilo aparte, con tiempo y memoria contados (SPEC-57). En
 * el principal, un archivo grande dejaba sin respuesta a todos los negocios
 * (médicos, ventanillas y televisores) mientras se leía.
 */
export function readReportApart(
  data: Uint8Array,
  timeZone: string,
  choice: FormatChoice = {},
): Promise<ReportRead> {
  if (!existsSync(WORKER)) return readReportFile(data, timeZone, choice);
  return new Promise((resolve) => {
    const worker = new Worker(WORKER, {
      workerData: { data, timeZone, choice },
      resourceLimits: { maxOldGenerationSizeMb: MAX_MEMORY_MB },
    });
    let settled = false;
    const finish = (read: ReportRead, problem?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (problem) logger.warn(problem);
      void worker.terminate();
      resolve(read);
    };
    const timer = setTimeout(
      () => finish(onlyError(TOO_HEAVY), `Pasó de ${READ_MS / 1000} s.`),
      READ_MS,
    );
    worker.once('message', (read: ReportRead) => finish(read));
    worker.once('error', (error: Error) =>
      finish(onlyError(TOO_HEAVY), error.message),
    );
    worker.once('exit', (code) =>
      finish(onlyError(TOO_HEAVY), `El hilo terminó con ${code}.`),
    );
  });
}
