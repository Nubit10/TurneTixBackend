import { AnnounceSettingsChanged } from '../realtime/decorators/announce-settings-changed.decorator';
import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { CreateOfficeDto } from './dto/create-office.dto';
import { ListOfficesDto } from './dto/list-offices.dto';
import { UpdateOfficeDto } from './dto/update-office.dto';
import { OfficesService } from './offices.service';

@ApiTags('Offices')
@Controller('offices')
export class OfficesController {
  constructor(private readonly officesService: OfficesService) {}

  @Get()
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS)
  findAll(@GetUser() user: AuthenticatedUser, @Query() query: ListOfficesDto) {
    return this.officesService.findAll(user, query);
  }

  @Get(':id')
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS)
  findOne(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.officesService.findOne(user, id);
  }

  @Post()
  @AnnounceSettingsChanged()
  @RequireSection('offices')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateOfficeDto,
    @Ip() ip: string,
  ) {
    return this.officesService.create(user, dto, ip || null);
  }

  @Patch(':id')
  @AnnounceSettingsChanged()
  @RequireSection('offices')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOfficeDto,
    @Ip() ip: string,
  ) {
    return this.officesService.update(user, id, dto, ip || null);
  }
}
