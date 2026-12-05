import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { RateLimiter } from '../helpers/rate-limiter';
import {
  isLiveChannel,
  isMutation,
  rejectWithRetryAfter,
  waitForPerson,
} from '../helpers/request-throttle';

/**
 * Interceptor global: cupo de mutaciones por persona. Es interceptor y no
 * guard porque corre DESPUÉS de los guards de cada ruta, cuando ya se sabe
 * quién es (`req.user`). Las lecturas no gastan este cupo.
 */
@Injectable()
export class PersonThrottleInterceptor implements NestInterceptor {
  constructor(private readonly limiter: RateLimiter) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') this.check(context);
    return next.handle();
  }

  private check(context: ExecutionContext) {
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: { id?: string } }>();
    if (!isMutation(request.method)) return;
    if (isLiveChannel(request.originalUrl ?? request.url)) return;

    const userId = request.user?.id;
    if (!userId) return;
    const wait = waitForPerson(this.limiter, 'user', userId);
    if (wait !== null)
      throw rejectWithRetryAfter(http.getResponse<Response>(), wait);
  }
}
