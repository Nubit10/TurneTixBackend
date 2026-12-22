import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import { CounterService } from './counter.service';
import {
  CounterNextDto,
  CounterQueryDto,
  CounterRepeatDto,
} from './dto/counter.dto';

/** La pantalla de la ventanilla (SPEC-28): su fila, llamar y cerrar. */
@ApiTags('Counter')
@Controller('counter')
export class CounterController {
  constructor(private readonly counterService: CounterService) {}

  @Get('options')
  @RequireSection('counter')
  options(@GetUser() user: AuthenticatedUser) {
    return this.counterService.options(user);
  }

  @Get()
  @RequireSection('counter')
  desk(@GetUser() user: AuthenticatedUser, @Query() query: CounterQueryDto) {
    return this.counterService.desk(user, query.serviceId, query.officeId);
  }

  @Post('next')
  @HttpCode(200)
  @RequireSection('counter')
  next(
    @GetUser() user: AuthenticatedUser,
    @Body() body: CounterNextDto,
    @Ip() ip: string,
  ) {
    return this.counterService.next(user, body, ip || null);
  }

  @Post('tickets/:id/repeat')
  @HttpCode(200)
  @RequireSection('counter')
  repeat(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CounterRepeatDto,
    @Ip() ip: string,
  ) {
    return this.counterService.repeat(
      user,
      id,
      body.timesCalledSeen,
      ip || null,
    );
  }

  @Post('tickets/:id/attended')
  @HttpCode(200)
  @RequireSection('counter')
  attended(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.counterService.close(
      user,
      id,
      TicketStatus.ATTENDED,
      ip || null,
    );
  }

  @Post('tickets/:id/absent')
  @HttpCode(200)
  @RequireSection('counter')
  absent(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.counterService.close(user, id, TicketStatus.ABSENT, ip || null);
  }
}
