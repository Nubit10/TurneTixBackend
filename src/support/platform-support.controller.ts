import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  Sse,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import {
  PLATFORM_CHANNEL,
  SUPPORT_PERSON,
} from '../realtime/interfaces/realtime-event';
import { RealtimeService } from '../realtime/realtime.service';
import { ListSupportTicketsDto } from './dto/list-support-tickets.dto';
import { SupportHoursDto } from './dto/support-hours.dto';
import { SupportMessageDto } from './dto/support-message.dto';
import { SupportPriorityDto } from './dto/support-priority.dto';
import { SupportTooLargeFilter } from './filters/support-too-large.filter';
import {
  sendSupportFile,
  SUPPORT_MESSAGE_BODY,
  SUPPORT_UPLOAD,
  withFile,
} from './helpers/support-http';
import { SupportFilesService } from './support-files.service';
import { SupportHoursService } from './support-hours.service';
import { SupportService } from './support.service';

/** La bandeja del dueño: el soporte de todos los negocios (SPEC-55). */
@ApiTags('Support')
@Controller('platform/support')
@Auth(UserRole.SUPER_ADMIN)
export class PlatformSupportController {
  constructor(
    private readonly support: SupportService,
    private readonly files: SupportFilesService,
    private readonly hours: SupportHoursService,
    private readonly realtime: RealtimeService,
  ) {}

  @Sse('stream')
  stream(
    @Headers('last-event-id') lastEventId: string | undefined,
    @Query('since') since: string | undefined,
    @Ip() ip: string,
    @Req() request: Request,
  ) {
    return this.realtime.open({
      businessId: PLATFORM_CHANNEL,
      ip: ip || null,
      mark: lastEventId || since || null,
      response: request.res as Response,
      signals: { person: SUPPORT_PERSON, hears: () => true },
    });
  }

  @Get('summary')
  summary() {
    return this.support.summary();
  }

  @Get('hours')
  readHours() {
    return this.hours.read();
  }

  @Put('hours')
  saveHours(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: SupportHoursDto,
    @Ip() ip: string,
  ) {
    return this.hours.save(user, dto, ip || null);
  }

  @Get('tickets')
  list(@Query() query: ListSupportTicketsDto) {
    return this.support.list(query);
  }

  @Get('tickets/:id')
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.support.ticket(id);
  }

  @Post('tickets/:id/messages')
  @UseFilters(SupportTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', SUPPORT_UPLOAD))
  @ApiConsumes('multipart/form-data')
  @ApiBody(SUPPORT_MESSAGE_BODY)
  answer(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportMessageDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return withFile(file, (incoming) =>
      this.support.answer(user, id, { text: dto.text ?? '', file: incoming }),
    );
  }

  @Post('tickets/:id/read')
  @HttpCode(204)
  read(@Param('id', ParseUUIDPipe) id: string) {
    return this.support.readByOwner(id);
  }

  @Post('tickets/:id/typing')
  @HttpCode(204)
  typing(@Param('id', ParseUUIDPipe) id: string) {
    return this.support.ownerTyping(id);
  }

  @Patch('tickets/:id')
  priority(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportPriorityDto,
  ) {
    return this.support.setPriority(id, dto.isPriority);
  }

  @Post('tickets/:id/close')
  @HttpCode(200)
  close(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.close(user, id);
  }

  @Get('files/:messageId')
  async file(
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Res() response: Response,
  ) {
    const file = await this.support.ownerFile(messageId);
    await sendSupportFile(response, this.files.directory, file);
  }
}
