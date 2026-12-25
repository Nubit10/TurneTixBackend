import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RateLimiter } from '../helpers/rate-limiter';
import {
  isLiveChannel,
  isMutation,
  rejectWithRetryAfter,
  waitForIp,
  waitForStream,
} from '../helpers/request-throttle';

/**
 * Guard global: cupo de peticiones y de mutaciones por IP. Corre antes que la
 * autenticación, así que también frena a quien no tiene sesión.
 */
@Injectable()
export class IpThrottleGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const ip = request.ip;
    if (!ip) return true;
    const wait = isLiveChannel(request.originalUrl ?? request.url)
      ? waitForStream(this.limiter, ip)
      : waitForIp(this.limiter, ip, isMutation(request.method));
    if (wait !== null)
      throw rejectWithRetryAfter(http.getResponse<Response>(), wait);
    return true;
  }
}
