import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';
import { IntegrationError } from '../helpers/integration-error';

/**
 * En la API de integración todo error sale como `{ statusCode, code,
 * message, field? }` (también los del framework, como un JSON roto), y el 429
 * lleva `Retry-After`.
 */
@Catch()
export class IntegrationExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('IntegrationApi');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof IntegrationError) {
      const body = exception.getResponse() as Record<string, unknown>;
      if (typeof body.retryAfter === 'number')
        res.setHeader('Retry-After', String(body.retryAfter));
      res.status(exception.getStatus()).json(body);
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      const message =
        typeof raw === 'string'
          ? raw
          : Array.isArray((raw as { message?: unknown }).message)
            ? (raw as { message: string[] }).message.join(' ')
            : typeof (raw as { message?: unknown }).message === 'string'
              ? (raw as { message: string }).message
              : exception.message;
      const code =
        status === 404
          ? 'not_found'
          : status === 413
            ? 'payload_too_large'
            : status === 429
              ? 'rate_limited'
              : status >= 500
                ? 'internal_error'
                : 'validation_failed';
      res.status(status).json({
        statusCode: status,
        code,
        message:
          status === 400 && /JSON/i.test(message)
            ? 'El cuerpo no es un JSON válido.'
            : message,
      });
      return;
    }
    this.logger.error(
      exception instanceof Error ? exception.stack : String(exception),
    );
    res.status(500).json({
      statusCode: 500,
      code: 'internal_error',
      message: 'DigiTurno tuvo una falla. Reintenta con el mismo id.',
    });
  }
}

/**
 * Global: en /api/v1/integration/* usa el formato de la integración (también
 * para lo que falla antes del controlador, como un JSON roto); en el resto,
 * el filtro normal de Nest.
 */
@Catch()
export class IntegrationAwareExceptionFilter extends BaseExceptionFilter {
  private readonly integration = new IntegrationExceptionFilter();

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() === 'http') {
      const url = host.switchToHttp().getRequest<Request>().originalUrl ?? '';
      if (url.startsWith('/api/v1/integration/'))
        return this.integration.catch(exception, host);
    }
    return super.catch(exception, host);
  }
}
