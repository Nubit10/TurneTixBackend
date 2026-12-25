import { parentPort, workerData } from 'node:worker_threads';
import { type FormatChoice, readReportFile } from './report-file';

/** Lee el reporte en un hilo aparte: ver `report-reader.ts`. */
const { data, timeZone, choice } = workerData as {
  data: Uint8Array;
  timeZone: string;
  choice: FormatChoice;
};

void readReportFile(data, timeZone, choice).then((read) =>
  parentPort?.postMessage(read),
);
