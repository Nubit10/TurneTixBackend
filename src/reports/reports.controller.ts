import { Controller, Get, Ip, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { ReportQueryDto } from './dto/report-query.dto';
import { ReportsService } from './reports.service';

/** Reportes (SPEC-27): turnos de un periodo y sus resúmenes, para el PDF. */
@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('tickets')
  @RequireSection('reports')
  tickets(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ReportQueryDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.reportsService.tickets(user, query, ip || null, response);
  }
}
