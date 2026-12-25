import {
  Body,
  Controller,
  Get,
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
import { SECTION_CHANGE_PROFESSIONAL } from '../auth/interfaces/sections';
import { AppointmentsService } from './appointments.service';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';
import { ChangeProfessionalDto } from './dto/change-professional.dto';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { DayDto, ListAppointmentsDto } from './dto/list-appointments.dto';
import { RescheduleAppointmentDto } from './dto/reschedule-appointment.dto';
import { ScheduleDto, SchedulePageDto } from './dto/schedule.dto';
import { SearchAppointmentsDto } from './dto/search-appointments.dto';

/**
 * Citas (SPEC-08). No hay DELETE: cancelar conserva la fila con quién,
 * cuándo y por qué. Nombre y documento del paciente solo viajan aquí, con
 * sesión.
 */
@ApiTags('Appointments')
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointmentsService: AppointmentsService) {}

  @Get()
  @RequireSection('appointments', 'agenda')
  findAll(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ListAppointmentsDto,
  ) {
    return this.appointmentsService.findAll(user, query);
  }

  @Post()
  @RequireSection('appointments', 'agenda')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateAppointmentDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.create(user, dto, ip || null);
  }

  /** Registrar la llegada del paciente: nace su turno (SPEC-13). */
  @Post(':id/arrival')
  @RequireSection('arrivals', 'appointments', 'agenda')
  registerArrival(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.registerArrival(user, id, ip || null);
  }

  /** La agenda de una jornada en tarjetas (SPEC-12). Cualquier día: es lectura. */
  @Get('schedule')
  @RequireSection('appointments', 'agenda')
  schedule(@GetUser() user: AuthenticatedUser, @Query() query: ScheduleDto) {
    return this.appointmentsService.schedule(user, query);
  }

  /** Las citas siguientes de una tarjeta (scroll dentro de la tarjeta). */
  @Get('schedule/:professionalId')
  @RequireSection('appointments', 'agenda')
  schedulePage(
    @GetUser() user: AuthenticatedUser,
    @Param('professionalId', ParseUUIDPipe) professionalId: string,
    @Query() query: SchedulePageDto,
  ) {
    return this.appointmentsService.schedulePage(user, professionalId, query);
  }

  /** Lo mismo con la búsqueda en el cuerpo: el nombre no va en la URL (SPEC-42). */
  @Post('schedule/search')
  @HttpCode(200)
  @RequireSection('appointments', 'agenda')
  searchSchedule(@GetUser() user: AuthenticatedUser, @Body() dto: ScheduleDto) {
    return this.appointmentsService.schedule(user, dto);
  }

  @Post('schedule/:professionalId/search')
  @HttpCode(200)
  @RequireSection('appointments', 'agenda')
  searchSchedulePage(
    @GetUser() user: AuthenticatedUser,
    @Param('professionalId', ParseUUIDPipe) professionalId: string,
    @Body() dto: SchedulePageDto,
  ) {
    return this.appointmentsService.schedulePage(user, professionalId, dto);
  }

  /** El documento o el nombre (SPEC-49) van en el cuerpo, nunca en la URL. */
  @Post('search')
  @HttpCode(200)
  @RequireSection('arrivals', 'appointments')
  search(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: SearchAppointmentsDto,
  ) {
    return this.appointmentsService.search(user, dto);
  }

  /**
   * Los médicos con cupo ese día. La usan «Cambiar profesional» y «Nueva cita»:
   * por eso basta Citas o Agenda (SPEC-57). Antes pedía la llave de cambiar
   * profesional, y a la admisionista «Nueva cita» no le cargaba nunca.
   */
  @Get('target-professionals')
  @RequireSection('appointments', 'agenda')
  targetProfessionals(
    @GetUser() user: AuthenticatedUser,
    @Query() query: DayDto,
  ) {
    return this.appointmentsService.targetProfessionals(user, query.date);
  }

  @Patch(':id/reschedule')
  @RequireSection('appointments', 'agenda')
  reschedule(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RescheduleAppointmentDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.reschedule(user, id, dto, ip || null);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequireSection('appointments', 'agenda')
  cancel(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelAppointmentDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.cancel(user, id, dto, ip || null);
  }

  @Post(':id/change-professional')
  @HttpCode(200)
  @RequireSection(SECTION_CHANGE_PROFESSIONAL)
  changeProfessional(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeProfessionalDto,
    @Ip() ip: string,
  ) {
    return this.appointmentsService.changeProfessional(
      user,
      id,
      dto,
      ip || null,
    );
  }
}
