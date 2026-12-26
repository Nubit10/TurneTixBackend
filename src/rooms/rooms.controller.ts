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
import { CreateDeskDto } from '../admissions/dto/admission.dto';
import { CreateRoomDto, RoomOrderDto, UpdateRoomDto } from './dto/room.dto';
import { RoomsService } from './rooms.service';

/**
 * Las salas de espera (SPEC-62). Verlas y crear una también hace falta para
 * crear un consultorio: vale la sección `offices`.
 */
@ApiTags('Rooms')
@Controller('rooms')
export class RoomsController {
  constructor(private readonly rooms: RoomsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens', 'offices')
  list(@GetUser() user: AuthenticatedUser) {
    return this.rooms.list(user);
  }

  @Post()
  @RequireSection('screens', 'offices')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateRoomDto,
    @Ip() ip: string,
  ) {
    return this.rooms.create(user, dto, ip || null);
  }

  /** Antes de `:id` para que "order" no se lea como un id. */
  @Put('order')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  order(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: RoomOrderDto,
    @Ip() ip: string,
  ) {
    return this.rooms.order(user, dto, ip || null);
  }

  @Patch(':id')
  @RequireSection('screens')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoomDto,
    @Ip() ip: string,
  ) {
    return this.rooms.update(user, id, dto, ip || null);
  }

  @Delete(':id')
  @RequireSection('screens')
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.rooms.remove(user, id, ip || null);
  }

  /** SPEC-36: una ventanilla de admisión en la sala. */
  @Post(':id/desks')
  @RequireSection('screens')
  createDesk(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDeskDto,
    @Ip() ip: string,
  ) {
    return this.rooms.createDesk(user, id, dto, ip || null);
  }
}
