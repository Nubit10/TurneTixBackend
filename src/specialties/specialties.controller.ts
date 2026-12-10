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
import { CreateSpecialtyDto } from './dto/create-specialty.dto';
import { UpdateSpecialtyDto } from './dto/update-specialty.dto';
import { SpecialtiesService } from './specialties.service';

@ApiTags('Specialties')
@Controller('specialties')
export class SpecialtiesController {
  constructor(
    private readonly specialtiesService: SpecialtiesService,
    private readonly professionalsService: ProfessionalsService,
  ) {}

  /** Trae también las inactivas: mismas secciones que `GET /services?all=true`. */
  @Get()
  @RequireSection('services', 'offices', 'professionals')
  findAll(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ListByServiceDto,
  ) {
    return this.specialtiesService.findAll(user, query.serviceId);
  }

  /** Los vigentes de todos los médicos: `{ [professionalId]: [...] }`. */
  @Get('by-professional')
  @RequireSection('professionals', 'appointments', 'agenda')
  byProfessional(@GetUser() user: AuthenticatedUser) {
    return this.professionalsService.currentByProfessional(user, 'specialties');
  }

  @Post()
  @AnnounceSettingsChanged()
  @RequireSection('services')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateSpecialtyDto,
    @Ip() ip: string,
  ) {
    return this.specialtiesService.create(user, dto, ip || null);
  }

  @Patch(':id')
  @AnnounceSettingsChanged()
  @RequireSection('services')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSpecialtyDto,
    @Ip() ip: string,
  ) {
    return this.specialtiesService.update(user, id, dto, ip || null);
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
    await this.specialtiesService.remove(user, id, ip || null);
  }
}
