import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Response } from 'express';

/** El tope del archivo de la carga (monolito: `MAXIMO_BYTES`). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Multer responde "File too large": aquí, en español y con el tope. */
@Catch(PayloadTooLargeException)
export class FileTooLargeFilter implements ExceptionFilter {
  catch(_exception: PayloadTooLargeException, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(HttpStatus.PAYLOAD_TOO_LARGE)
      .json({
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        error: 'Payload Too Large',
        message: `El archivo pesa más de ${MAX_FILE_BYTES / 1024 / 1024} MB. Súbelo por días.`,
      });
  }
}
