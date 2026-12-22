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
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { CreateServiceDto } from './dto/create-service.dto';
import { ListCatalogDto } from './dto/list-catalog.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { ServicesService } from './services.service';

@ApiTags('Services')
@Controller('services')
export class ServicesController {
  constructor(private readonly servicesService: ServicesService) {}

  @Get()
  @Auth(UserRole.ADMIN, UserRole.ADMISSIONS)
  findAll(@GetUser() user: AuthenticatedUser, @Query() query: ListCatalogDto) {
    return this.servicesService.findAll(user, query.all);
  }

  @Post()
  @AnnounceSettingsChanged()
  @RequireSection('services')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateServiceDto,
    @Ip() ip: string,
  ) {
    return this.servicesService.create(user, dto, ip || null);
  }

  @Patch(':id')
  @AnnounceSettingsChanged()
  @RequireSection('services')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateServiceDto,
    @Ip() ip: string,
  ) {
    return this.servicesService.update(user, id, dto, ip || null);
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
    await this.servicesService.remove(user, id, ip || null);
  }
}
