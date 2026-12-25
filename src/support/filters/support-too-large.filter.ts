import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Response } from 'express';
import { SUPPORT_LIMITS } from '../helpers/support-files';

/** Multer responde "File too large": aquí, en español. */
@Catch(PayloadTooLargeException)
export class SupportTooLargeFilter implements ExceptionFilter {
  catch(_exception: PayloadTooLargeException, host: ArgumentsHost) {
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(HttpStatus.PAYLOAD_TOO_LARGE)
      .json({
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        error: 'Payload Too Large',
        message: `El archivo pesa más de ${SUPPORT_LIMITS.fileBytes / 1024 / 1024} MB. Si es un video, envía uno más corto.`,
      });
  }
}
