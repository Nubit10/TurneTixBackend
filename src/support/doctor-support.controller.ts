import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GetDoctor } from '../doctor-access/decorators/get-doctor.decorator';
import type { DoctorSession } from '../doctor-access/doctor-session.service';
import { DoctorSessionGuard } from '../doctor-access/guards/doctor-session.guard';
import { ListMySupportTicketsDto } from './dto/list-support-tickets.dto';
import { SupportMessageDto } from './dto/support-message.dto';
import { CreateSupportTicketDto } from './dto/support-ticket.dto';
import { SupportTooLargeFilter } from './filters/support-too-large.filter';
import {
  sendSupportFile,
  SUPPORT_MESSAGE_BODY,
  SUPPORT_UPLOAD,
  withFile,
} from './helpers/support-http';
import type { SupportRequester } from './interfaces/support-requester';
import { SupportFilesService } from './support-files.service';
import { SupportService } from './support.service';

const requesterOf = (doctor: DoctorSession): SupportRequester => ({
  businessId: doctor.businessId,
  userId: null,
  professionalId: doctor.professionalId,
  name: doctor.name,
  role: 'DOCTOR',
});

/** Lo mismo para el médico que entró con su PIN: su sesión solo sirve en `/doctor`. */
@ApiTags('Support')
@ApiBearerAuth()
@Controller('doctor/support')
@UseGuards(DoctorSessionGuard)
export class DoctorSupportController {
  constructor(
    private readonly support: SupportService,
    private readonly files: SupportFilesService,
  ) {}

  @Get('summary')
  summary(@GetDoctor() doctor: DoctorSession) {
    return this.support.mySummary(requesterOf(doctor));
  }

  @Get('tickets')
  list(
    @GetDoctor() doctor: DoctorSession,
    @Query() query: ListMySupportTicketsDto,
  ) {
    return this.support.myTickets(requesterOf(doctor), query);
  }

  @Post('tickets')
  @UseFilters(SupportTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', SUPPORT_UPLOAD))
  @ApiConsumes('multipart/form-data')
  open(
    @GetDoctor() doctor: DoctorSession,
    @Body() dto: CreateSupportTicketDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return withFile(file, (incoming) =>
      this.support.open(requesterOf(doctor), dto, incoming),
    );
  }

  @Get('tickets/:id')
  detail(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.myTicket(requesterOf(doctor), id);
  }

  @Post('tickets/:id/messages')
  @UseFilters(SupportTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', SUPPORT_UPLOAD))
  @ApiConsumes('multipart/form-data')
  @ApiBody(SUPPORT_MESSAGE_BODY)
  ask(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportMessageDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return withFile(file, (incoming) =>
      this.support.ask(requesterOf(doctor), id, {
        text: dto.text ?? '',
        file: incoming,
      }),
    );
  }

  @Post('tickets/:id/read')
  @HttpCode(204)
  read(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.readMine(requesterOf(doctor), id);
  }

  @Post('tickets/:id/typing')
  @HttpCode(204)
  typing(
    @GetDoctor() doctor: DoctorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.typing(requesterOf(doctor), id);
  }

  @Get('files/:messageId')
  async file(
    @GetDoctor() doctor: DoctorSession,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Res() response: Response,
  ) {
    const file = await this.support.myFile(requesterOf(doctor), messageId);
    await sendSupportFile(response, this.files.directory, file);
  }
}
