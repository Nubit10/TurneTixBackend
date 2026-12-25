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
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { requireBusiness } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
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
import type {
  SupportRequester,
  SupportRole,
} from './interfaces/support-requester';
import { SupportFilesService } from './support-files.service';
import { SupportService } from './support.service';

const requesterOf = (user: AuthenticatedUser): SupportRequester => ({
  businessId: requireBusiness(user),
  userId: user.id,
  professionalId: null,
  name: user.fullName,
  role: user.role as Exclude<SupportRole, 'DOCTOR'>,
});

/** Los tickets del personal de un negocio (SPEC-55): no es una sección, lo tienen todos. */
@ApiTags('Support')
@Controller('support')
@Auth(UserRole.ADMIN, UserRole.ADMISSIONS, UserRole.PORTER)
export class SupportController {
  constructor(
    private readonly support: SupportService,
    private readonly files: SupportFilesService,
  ) {}

  @Get('summary')
  summary(@GetUser() user: AuthenticatedUser) {
    return this.support.mySummary(requesterOf(user));
  }

  @Get('tickets')
  list(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ListMySupportTicketsDto,
  ) {
    return this.support.myTickets(requesterOf(user), query);
  }

  @Post('tickets')
  @UseFilters(SupportTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', SUPPORT_UPLOAD))
  @ApiConsumes('multipart/form-data')
  open(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateSupportTicketDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return withFile(file, (incoming) =>
      this.support.open(requesterOf(user), dto, incoming),
    );
  }

  @Get('tickets/:id')
  detail(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.myTicket(requesterOf(user), id);
  }

  @Post('tickets/:id/messages')
  @UseFilters(SupportTooLargeFilter)
  @UseInterceptors(FileInterceptor('file', SUPPORT_UPLOAD))
  @ApiConsumes('multipart/form-data')
  @ApiBody(SUPPORT_MESSAGE_BODY)
  ask(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportMessageDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return withFile(file, (incoming) =>
      this.support.ask(requesterOf(user), id, {
        text: dto.text ?? '',
        file: incoming,
      }),
    );
  }

  @Post('tickets/:id/read')
  @HttpCode(204)
  read(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.readMine(requesterOf(user), id);
  }

  @Post('tickets/:id/typing')
  @HttpCode(204)
  typing(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.support.typing(requesterOf(user), id);
  }

  @Get('files/:messageId')
  async file(
    @GetUser() user: AuthenticatedUser,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Res() response: Response,
  ) {
    const file = await this.support.myFile(requesterOf(user), messageId);
    await sendSupportFile(response, this.files.directory, file);
  }
}
