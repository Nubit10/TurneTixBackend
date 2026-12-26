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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { DeskFunctionsService } from './desk-functions.service';
import { DeskFunctionDto } from './dto/desk-function.dto';

/** Lo que hace cada ventanilla (SPEC-63): el catálogo del negocio. */
@ApiTags('Rooms')
@Controller('desk-functions')
export class DeskFunctionsController {
  constructor(private readonly functions: DeskFunctionsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  list(@GetUser() user: AuthenticatedUser) {
    return this.functions.list(user);
  }

  @Post()
  @RequireSection('screens')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: DeskFunctionDto,
    @Ip() ip: string,
  ) {
    return this.functions.create(user, dto.name, ip || null);
  }

  @Patch(':id')
  @RequireSection('screens')
  rename(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeskFunctionDto,
    @Ip() ip: string,
  ) {
    return this.functions.rename(user, id, dto.name, ip || null);
  }

  @Delete(':id')
  @RequireSection('screens')
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.functions.remove(user, id, ip || null);
  }
}
