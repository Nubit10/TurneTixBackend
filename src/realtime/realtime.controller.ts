import { Controller, Headers, Ip, Query, Req, Sse } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { UserRole } from '../auth/interfaces/user-role';
import { RealtimeService } from './realtime.service';

/** El canal en vivo del personal (SPEC-18): admisiones, Citas, "Turnos en curso". */
@ApiTags('Realtime')
@Controller('realtime')
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  @Sse('stream')
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS, UserRole.PORTER)
  stream(
    @GetUser('businessId') businessId: string,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Query('since') since: string | undefined,
    @Ip() ip: string,
    @Req() request: Request,
  ) {
    return this.realtime.open({
      businessId,
      ip: ip || null,
      mark: lastEventId || since || null,
      response: request.res as Response,
    });
  }
}
