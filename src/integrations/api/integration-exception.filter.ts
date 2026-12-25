import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';
import { databaseProblem } from '../../common/helpers/database-problem';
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
 *
 * Un dato que la base no admite, o una dirección mal escrita, es un 400 y no una
 * falla del servidor (SPEC-57).
 */
@Catch()
export class IntegrationAwareExceptionFilter extends BaseExceptionFilter {
  private readonly integration = new IntegrationExceptionFilter();

  private readonly log = new Logger('Datos');

  catch(thrown: unknown, host: ArgumentsHost) {
    const exception = this.blameTheInput(thrown);
    if (host.getType() === 'http') {
      const url = host.switchToHttp().getRequest<Request>().originalUrl ?? '';
      if (url.startsWith('/api/v1/integration/'))
        return this.integration.catch(exception, host);
    }
    return super.catch(exception, host);
  }

  private blameTheInput(error: unknown): unknown {
    if (error instanceof HttpException) return error;
    if (error instanceof URIError)
      return new BadRequestException('La dirección pedida no es válida.');
    // Lo lanza el lector del cuerpo, no Nest: sin esto salía como 500 o en inglés.
    if ((error as { type?: unknown })?.type === 'entity.too.large')
      return new PayloadTooLargeException(
        'Se envió demasiada información de una vez.',
      );
    const problem = databaseProblem(error);
    if (!problem) return error;
    this.log.warn(error instanceof Error ? error.message : String(error));
    return problem;
  }
}
