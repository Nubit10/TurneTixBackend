import {
  Body,
  Controller,
  Get,
  Header,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  CreateScreenGroupDto,
  PutPresentationDto,
  UpdateScreenGroupDto,
} from './dto/screen-group.dto';
import { ScreenGroupsService } from './screen-groups.service';

/** Los grupos de TV del panel "Televisores" (SPEC-21). */
@ApiTags('Screen groups')
@Controller('screen-groups')
export class ScreenGroupsController {
  constructor(private readonly groups: ScreenGroupsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  list(@GetUser() user: AuthenticatedUser) {
    return this.groups.list(user);
  }

  @Get('uncovered-doctors')
  @RequireSection('screens')
  uncovered(@GetUser() user: AuthenticatedUser) {
    return this.groups.uncovered(user);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateScreenGroupDto,
    @Ip() ip: string,
  ) {
    return this.groups.create(user, dto, ip || null);
  }

  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateScreenGroupDto,
    @Ip() ip: string,
  ) {
    return this.groups.update(user, id, dto, ip || null);
  }

  @Post(':id/pin')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  newPin(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.groups.newPin(user, id, ip || null);
  }

  @Post(':id/general-pin')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  cedeGeneralPin(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.groups.cedeGeneralPin(user, id, ip || null);
  }

  @Get(':id/presentation')
  @RequireSection('screens')
  presentation(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.groups.presentation(user, id);
  }

  @Put(':id/presentation')
  @RequireSection('screens')
  putPresentation(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PutPresentationDto,
    @Ip() ip: string,
  ) {
    return this.groups.putPresentation(user, id, dto, ip || null);
  }
}
