import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  ADMISSION_REGISTER_SECTION,
  ADMISSIONS_SECTION,
} from '../auth/interfaces/sections';
import { TicketStatus } from '../tickets/interfaces/ticket-status';
import { AdmissionsService } from './admissions.service';
import { DirectReferralDto, ReferDto } from './dto/referral.dto';
import {
  AdmissionCallDto,
  AdmissionRepeatDto,
  DeskQueryDto,
  EditAdmissionDto,
  RegisterAdmissionDto,
} from './dto/admission.dto';

/**
 * Admisiones (SPEC-36). Registrar: portero y admisionista
 * (`admission-register`). Llamar: admisionista (`admissions`).
 */
@ApiTags('Admissions')
@Controller('admissions')
export class AdmissionsController {
  constructor(private readonly admissions: AdmissionsService) {}

  // --- Registrar ---

  @Get('rooms')
  @Header('Cache-Control', 'no-store')
  @RequireSection(ADMISSION_REGISTER_SECTION, ADMISSIONS_SECTION)
  rooms(@GetUser() user: AuthenticatedUser) {
    return this.admissions.rooms(user);
  }

  @Post('tickets')
  @RequireSection(ADMISSION_REGISTER_SECTION)
  register(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: RegisterAdmissionDto,
    @Ip() ip: string,
  ) {
    return this.admissions.register(user, dto, ip || null);
  }

  @Get('tickets/mine')
  @Header('Cache-Control', 'no-store')
  @RequireSection(ADMISSION_REGISTER_SECTION)
  mine(@GetUser() user: AuthenticatedUser) {
    return this.admissions.mine(user);
  }

  @Patch('tickets/:id')
  @RequireSection(ADMISSION_REGISTER_SECTION, ADMISSIONS_SECTION)
  edit(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditAdmissionDto,
    @Ip() ip: string,
  ) {
    return this.admissions.edit(user, id, dto, ip || null);
  }

  @Post('tickets/:id/cancel')
  @HttpCode(200)
  @RequireSection(ADMISSION_REGISTER_SECTION, ADMISSIONS_SECTION)
  cancel(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.admissions.cancel(user, id, ip || null);
  }

  // --- Llamar ---

  @Get('options')
  @Header('Cache-Control', 'no-store')
  @RequireSection(ADMISSIONS_SECTION)
  options(@GetUser() user: AuthenticatedUser) {
    return this.admissions.options(user);
  }

  @Get('desk')
  @Header('Cache-Control', 'no-store')
  @RequireSection(ADMISSIONS_SECTION)
  desk(@GetUser() user: AuthenticatedUser, @Query() query: DeskQueryDto) {
    return this.admissions.desk(user, query.officeId);
  }

  @Post('next')
  @HttpCode(200)
  @RequireSection(ADMISSIONS_SECTION)
  next(
    @GetUser() user: AuthenticatedUser,
    @Body() body: AdmissionCallDto,
    @Ip() ip: string,
  ) {
    return this.admissions.next(user, body, ip || null);
  }

  @Post('tickets/:id/call')
  @HttpCode(200)
  @RequireSection(ADMISSIONS_SECTION)
  call(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdmissionCallDto,
    @Ip() ip: string,
  ) {
    return this.admissions.callOne(user, id, body, ip || null);
  }

  // --- Enviar al consultorio (SPEC-41) ---

  @Get('destinations')
  @Header('Cache-Control', 'no-store')
  @RequireSection(ADMISSIONS_SECTION)
  destinations(@GetUser() user: AuthenticatedUser) {
    return this.admissions.destinations(user);
  }

  @Post('tickets/:id/refer')
  @HttpCode(200)
  @RequireSection(ADMISSIONS_SECTION)
  refer(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReferDto,
    @Ip() ip: string,
  ) {
    return this.admissions.refer(user, id, body, ip || null);
  }

  /** Sin portero: registrar y enviar de una vez, sin llamar por el televisor. */
  @Post('direct')
  @RequireSection(ADMISSIONS_SECTION)
  direct(
    @GetUser() user: AuthenticatedUser,
    @Body() body: DirectReferralDto,
    @Ip() ip: string,
  ) {
    return this.admissions.direct(user, body, ip || null);
  }

  @Post('tickets/:id/repeat')
  @HttpCode(200)
  @RequireSection(ADMISSIONS_SECTION)
  repeat(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AdmissionRepeatDto,
    @Ip() ip: string,
  ) {
    return this.admissions.repeat(user, id, body.timesCalledSeen, ip || null);
  }

  @Post('tickets/:id/attended')
  @HttpCode(200)
  @RequireSection(ADMISSIONS_SECTION)
  attended(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.admissions.close(user, id, TicketStatus.ATTENDED, ip || null);
  }

  @Post('tickets/:id/absent')
  @HttpCode(200)
  @RequireSection(ADMISSIONS_SECTION)
  absent(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.admissions.close(user, id, TicketStatus.ABSENT, ip || null);
  }
}
