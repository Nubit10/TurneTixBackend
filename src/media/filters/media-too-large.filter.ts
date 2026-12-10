import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Response } from 'express';
import { MEDIA_LIMITS } from '../helpers/media';

/**
 * Multer responde "File too large" al pasar el tope mayor (el del video):
 * aquí, en español. El tope de la imagen lo pone el servicio con su mensaje.
 */
@Catch(PayloadTooLargeException)
export class MediaTooLargeFilter implements ExceptionFilter {
  catch(exception: PayloadTooLargeException, host: ArgumentsHost) {
    const fromMulter = exception.message === 'File too large';
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(HttpStatus.PAYLOAD_TOO_LARGE)
      .json({
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        error: 'Payload Too Large',
        message: fromMulter
          ? `El archivo pesa más de ${MEDIA_LIMITS.videoBytes / 1024 / 1024} MB.`
          : exception.message,
      });
  }
}
