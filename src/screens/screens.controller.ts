import {
  Body,
  Controller,
  Delete,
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
import { AssignScreenGroupDto } from '../screen-groups/dto/screen-group.dto';
import { RenameScreenDto } from './dto/screen.dto';
import { ScreensService } from './screens.service';

/** El panel "Televisores" del administrador (SPEC-20). */
@ApiTags('Screens')
@Controller('screens')
export class ScreensController {
  constructor(private readonly screens: ScreensService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  list(@GetUser() user: AuthenticatedUser) {
    return this.screens.list(user);
  }

  @Post('pin')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  createPin(@GetUser() user: AuthenticatedUser, @Ip() ip: string) {
    return this.screens.createPin(user, ip || null);
  }

  @Patch(':id')
  @RequireSection('screens')
  rename(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RenameScreenDto,
    @Ip() ip: string,
  ) {
    return this.screens.rename(user, id, dto.name, ip || null);
  }

  /** SPEC-21: a un grupo, o `null` (muestra todo). */
  @Put(':id/group')
  @RequireSection('screens')
  assignGroup(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignScreenGroupDto,
    @Ip() ip: string,
  ) {
    return this.screens.assignGroup(user, id, dto.groupId, ip || null);
  }

  @Delete(':id')
  @RequireSection('screens')
  unlink(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.screens.unlink(user, id, ip || null);
  }
}
