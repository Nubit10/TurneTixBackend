import {
  Body,
  Controller,
  Get,
  Headers,
  Ip,
  Req,
  Sse,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GetDoctor } from '../doctor-access/decorators/get-doctor.decorator';
import {
  type DoctorSession,
  DoctorSessionService,
} from '../doctor-access/doctor-session.service';
import type { Request, Response } from 'express';
import {
  eventForPerson,
  personKey,
  signalForPerson,
} from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { DoctorSessionGuard } from '../doctor-access/guards/doctor-session.guard';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import { DoctorDeskService } from './doctor-desk.service';
import {
  CallDto,
  ConfirmCloseDto,
  DeskQueryDto,
  NextDto,
  RecallDto,
  RepeatDto,
} from './dto/doctor-desk.dto';
import { TicketCallsService } from './ticket-calls.service';
import { UnrecordedClosesService } from '../tickets/unrecorded-closes.service';

/** La pantalla del consultorio (SPEC-15): solo con la sesión del médico. */
@ApiTags('Doctor desk')
@ApiBearerAuth()
@Controller('doctor')
@UseGuards(DoctorSessionGuard)
export class DoctorDeskController {
  constructor(
    private readonly desk: DoctorDeskService,
    private readonly calls: TicketCallsService,
    private readonly unrecordedCloses: UnrecordedClosesService,
    private readonly realtime: RealtimeService,
    private readonly sessions: DoctorSessionService,
  ) {}

  /** El canal en vivo del médico (SPEC-18). Abrirlo no cuenta como actividad. */
  @Sse('stream')
  stream(
    @GetDoctor() doctor: DoctorSession,
    @Headers('last-event-id') lastEventId: string | undefined,
    @Query('since') since: string | undefined,
    @Ip() ip: string,
    @Req() request: Request,
  ) {
    const person = personKey({ professionalId: doctor.professionalId });
    return this.realtime.open({
      businessId: doctor.businessId,
      ip: ip || null,
      mark: lastEventId || since || null,
      response: request.res as Response,
      onOpen: this.realtime.watchDoctor(doctor.professionalId, () =>
        this.sessions.stillValid(doctor.sessionId),
      ),
      adapt: (event) =>
        eventForPerson(event, { professionalId: doctor.professionalId }),
      signals: {
        person,
        hears: (signal) => signalForPerson(signal, { person }),
      },
    });
  }

  @Get('desk')
  show(@GetDoctor() doctor: DoctorSession, @Query() query: DeskQueryDto) {
    return this.desk.desk(doctor, query.date);
  }

  @Post('tickets/next')
  @HttpCode(HttpStatus.OK)
  async next(@GetDoctor() doctor: DoctorSession, @Body() body: NextDto) {
    // Antes de llamar: el llamado cierra solo al paciente que tenía adentro.
    await this.unrecordedCloses.report(doctor, body.pendingCloses ?? []);
    return this.calls.call(doctor, null, body);
  }

  @Post('tickets/:id/call')
  @HttpCode(HttpStatus.OK)
  call(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CallDto,
  ) {
    return this.calls.call(doctor, id, body);
  }

  @Post('tickets/:id/repeat')
  @HttpCode(HttpStatus.OK)
  repeat(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RepeatDto,
  ) {
    return this.calls.repeat(doctor, id, body.timesCalledSeen);
  }

  @Post('tickets/:id/recall')
  @HttpCode(HttpStatus.OK)
  recall(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RecallDto,
  ) {
    return this.calls.recall(doctor, id, body);
  }

  @Post('tickets/:id/attended')
  @HttpCode(HttpStatus.OK)
  attended(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.calls.close(doctor, id, TicketStatus.ATTENDED);
  }

  @Post('tickets/:id/absent')
  @HttpCode(HttpStatus.OK)
  absent(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.calls.close(doctor, id, TicketStatus.ABSENT);
  }

  @Post('tickets/:id/confirm-close')
  @HttpCode(HttpStatus.OK)
  confirmClose(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ConfirmCloseDto,
  ) {
    return this.calls.confirmClose(doctor, id, body.result);
  }
}
