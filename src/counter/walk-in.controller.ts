import { Body, Controller, Get, Ip, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CounterService } from './counter.service';
import { IssueTicketDto } from './dto/counter.dto';

/** Entregar turnos de ventanilla en el mostrador (SPEC-28). */
@ApiTags('Walk-in tickets')
@Controller('walk-in-tickets')
export class WalkInController {
  constructor(private readonly counterService: CounterService) {}

  @Get('services')
  @RequireSection('walk-in')
  services(@GetUser() user: AuthenticatedUser) {
    return this.counterService.issuableServices(user);
  }

  @Post()
  @RequireSection('walk-in')
  issue(
    @GetUser() user: AuthenticatedUser,
    @Body() body: IssueTicketDto,
    @Ip() ip: string,
  ) {
    return this.counterService.issue(user, body, ip || null);
  }
}
