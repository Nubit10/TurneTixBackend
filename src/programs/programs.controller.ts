import { AnnounceSettingsChanged } from '../realtime/decorators/announce-settings-changed.decorator';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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
import { ProfessionalsService } from '../professionals/professionals.service';
import { ListByServiceDto } from '../common/dtos/list-by-service.dto';
import { CreateProgramDto } from './dto/create-program.dto';
import { UpdateProgramDto } from './dto/update-program.dto';
import { ProgramsService } from './programs.service';

@ApiTags('Programs')
@Controller('programs')
export class ProgramsController {
  constructor(
    private readonly programsService: ProgramsService,
    private readonly professionalsService: ProfessionalsService,
  ) {}

  /** Trae también los inactivos: mismas secciones que `GET /services?all=true`. */
  @Get()
  @RequireSection('services', 'offices', 'professionals')
  findAll(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ListByServiceDto,
  ) {
    return this.programsService.findAll(user, query.serviceId);
  }

  /** Los vigentes de todos los médicos: `{ [professionalId]: [...] }`. */
  @Get('by-professional')
  @RequireSection('professionals', 'appointments', 'agenda')
  byProfessional(@GetUser() user: AuthenticatedUser) {
    return this.professionalsService.currentByProfessional(user, 'programs');
  }

  @Post()
  @AnnounceSettingsChanged()
  @RequireSection('services')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateProgramDto,
    @Ip() ip: string,
  ) {
    return this.programsService.create(user, dto, ip || null);
  }

  @Patch(':id')
  @AnnounceSettingsChanged()
  @RequireSection('services')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProgramDto,
    @Ip() ip: string,
  ) {
    return this.programsService.update(user, id, dto, ip || null);
  }

  @Delete(':id')
  @AnnounceSettingsChanged()
  @RequireSection('services')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    await this.programsService.remove(user, id, ip || null);
  }
}
