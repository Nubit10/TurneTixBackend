import { Controller, Get, Ip, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { StatisticsQueryDto } from './dto/statistics-query.dto';
import { StatisticsService } from './statistics.service';

/** Estadísticas (SPEC-29): cifras agregadas de la atención, sin pacientes. */
@ApiTags('Statistics')
@Controller('statistics')
export class StatisticsController {
  constructor(private readonly statisticsService: StatisticsService) {}

  @Get()
  @RequireSection('statistics')
  statistics(
    @GetUser() user: AuthenticatedUser,
    @Query() query: StatisticsQueryDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.statisticsService.statistics(user, query, ip || null, response);
  }
}
