import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import {
  AssignProgramsDto,
  AssignSpecialtiesDto,
} from './dto/assign-programs.dto';
import { CreateProfessionalDto } from './dto/create-professional.dto';
import { ListProfessionalsDto } from './dto/list-professionals.dto';
import { UpdateProfessionalDto } from './dto/update-professional.dto';
import { ProfessionalsService } from './professionals.service';

/** No hay DELETE a propósito: un médico se desactiva. */
@ApiTags('Professionals')
@Controller('professionals')
export class ProfessionalsController {
  constructor(private readonly professionalsService: ProfessionalsService) {}

  @Get()
  @Auth(UserRole.ADMIN, UserRole.OPERATOR)
  findAll(
    @GetUser() user: AuthenticatedUser,
    @Query() query: ListProfessionalsDto,
  ) {
    return this.professionalsService.findAll(user, query);
  }

  @Get(':id')
  @Auth(UserRole.ADMIN, UserRole.OPERATOR)
  findOne(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.professionalsService.findOne(user, id);
  }

  @Post()
  @RequireSection('professionals')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateProfessionalDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.create(user, dto, ip || null);
  }

  @Patch(':id')
  @RequireSection('professionals')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProfessionalDto,
    @Ip() ip: string,
  ) {
    return this.professionalsService.update(user, id, dto, ip || null);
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
