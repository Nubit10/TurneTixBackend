import { AnnounceSettingsChanged } from '../realtime/decorators/announce-settings-changed.decorator';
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
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AppointmentsService } from '../appointments/appointments.service';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { SECTION_CHANGE_PROFESSIONAL } from '../auth/interfaces/sections';
import { UserRole } from '../auth/interfaces/user-role';
import { UsualOfficeDto } from '../office-assignments/dto/office-move.dto';
import { OfficeAssignmentsService } from '../office-assignments/office-assignments.service';
import {
  AssignProgramsDto,
  AssignSpecialtiesDto,
} from './dto/assign-programs.dto';
import { CreateProfessionalDto } from './dto/create-professional.dto';
import { ListProfessionalsDto } from './dto/list-professionals.dto';
import { RecalculateShiftsDto } from './dto/recalculate-shifts.dto';
import { UpdateProfessionalDto } from './dto/update-professional.dto';
import { ProfessionalsService } from './professionals.service';
import { UsualShiftsService } from './usual-shifts.service';

/** No hay DELETE a propósito: un médico se desactiva. */
@ApiTags('Professionals')
@Controller('professionals')
export class ProfessionalsController {
  constructor(
    private readonly professionalsService: ProfessionalsService,
    private readonly appointmentsService: AppointmentsService,
    private readonly officeAssignments: OfficeAssignmentsService,
    private readonly usualShifts: UsualShiftsService,
  ) {}

  @Get()
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS)
  findAll(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ListProfessionalsDto,
  ) {
    return this.professionalsService.findAll(user, query);
  }

  /** Qué jornada trabaja HOY cada médico, por sus citas (SPEC-09). Antes de `:id`. */
  @Get('shifts-today')
  @RequireSection('professionals')
  shiftsToday(@GetUser() user: AuthenticatedUser) {
    return this.appointmentsService.shiftsToday(user);
  }

  /** Jornada habitual según las citas (SPEC-10). Antes de `:id`. */
  @Post('shifts/recalculate')
  @AnnounceSettingsChanged()
  @HttpCode(200)
  @RequireSection('professionals')
  recalculateShifts(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: RecalculateShiftsDto,
    @Ip() ip: string,
  ) {
    return this.usualShifts.recalculateFor(user, dto, ip || null);
  }

  @Get(':id')
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS)
  findOne(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.professionalsService.findOne(user, id);
  }

  @Post()
  @AnnounceSettingsChanged()
  @RequireSection('professionals')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateProfessionalDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.create(user, dto, ip || null);
  }

  @Patch(':id')
  @AnnounceSettingsChanged()
  @RequireSection('professionals')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProfessionalDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.update(user, id, dto, ip || null);
  }

  /** Sus temporales de hoy en adelante, para ofrecer cancelarlos con el definitivo. */
  @Get(':id/usual-office')
  @RequireSection(SECTION_CHANGE_PROFESSIONAL)
  pendingTemporaries(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.officeAssignments.pending(user, id);
  }

  /** El "definitivo": llave de cambiar profesional y, en el service, Profesionales. */
  @Post(':id/usual-office')
  @HttpCode(200)
  @RequireSection(SECTION_CHANGE_PROFESSIONAL)
  changeUsualOffice(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UsualOfficeDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.changeUsualOffice(
      user,
      id,
      dto,
      ip || null,
    );
  }

  @Get(':id/programs')
  @RequireSection('professionals')
  programs(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.professionalsService.assignedTo(user, id, 'programs');
  }

  @Put(':id/programs')
  @AnnounceSettingsChanged()
  @RequireSection('professionals')
  replacePrograms(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignProgramsDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.replaceAssigned(
      user,
      id,
      dto.programIds,
      'programs',
      ip || null,
    );
  }

  @Get(':id/specialties')
  @RequireSection('professionals')
  specialties(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.professionalsService.assignedTo(user, id, 'specialties');
  }

  @Put(':id/specialties')
  @AnnounceSettingsChanged()
  @RequireSection('professionals')
  replaceSpecialties(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignSpecialtiesDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.replaceAssigned(
      user,
      id,
      dto.specialtyIds,
      'specialties',
      ip || null,
    );
  }
}
