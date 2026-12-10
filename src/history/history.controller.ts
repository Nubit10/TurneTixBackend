import { Controller, Get, Ip, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { HistoryQueryDto } from './dto/history-query.dto';
import { HistoryService } from './history.service';

/** Historial de turnos (SPEC-27): días anteriores, solo consulta. */
@ApiTags('History')
@Controller('history')
export class HistoryController {
  constructor(private readonly historyService: HistoryService) {}

  @Get()
  @RequireSection('history')
  history(
    @GetUser() user: AuthenticatedUser,
    @Query() query: HistoryQueryDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.historyService.history(user, query, ip || null, response);
  }
}
