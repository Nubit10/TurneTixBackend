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
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { CreateDeskDto } from '../admissions/dto/admission.dto';
import {
  CreateScreenDto,
  DisplayDto,
  PairRoomScreenDto,
} from '../screens/dto/screen.dto';
import { ScreenPairingService } from '../screens/screen-pairing.service';
import {
  CreateRoomDto,
  RoomOfficesDto,
  RoomOrderDto,
  ScreenOrderDto,
  UpdateRoomDto,
} from './dto/room.dto';
import { RoomsService } from './rooms.service';

/** Las salas y sus televisores en el panel "Televisores" (SPEC-30 y 31). */
@ApiTags('Rooms')
@Controller('rooms')
export class RoomsController {
  constructor(
    private readonly rooms: RoomsService,
    private readonly pairing: ScreenPairingService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  list(@GetUser() user: AuthenticatedUser) {
    return this.rooms.list(user);
  }

  @Post()
  @RequireSection('screens')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateRoomDto,
    @Ip() ip: string,
  ) {
    return this.rooms.create(user, dto, ip || null);
  }

  /** Antes de `:id` para que "order" no se lea como un id. */
  @Put('order')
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
  /** SPEC-38: qué consultorios están en esta sala. */
  @Put(':id/offices')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  setOffices(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoomOfficesDto,
    @Ip() ip: string,
  ) {
    return this.rooms.setOffices(user, id, dto, ip || null);
  }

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

  @Post(':id/screens')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  createScreen(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateScreenDto,
    @Ip() ip: string,
  ) {
    return this.rooms.createScreen(user, id, dto, ip || null);
  }

  /** SPEC-37: crea el televisor en la sala y lo vincula con su código. */
  @Post(':id/screens/pair')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  pairScreen(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PairRoomScreenDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.pairing.pairToRoom(user, id, dto, ip || null, response);
  }

  @Put(':id/screens/order')
  @RequireSection('screens')
  orderScreens(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ScreenOrderDto,
    @Ip() ip: string,
  ) {
    return this.rooms.orderScreens(user, id, dto, ip || null);
  }

  /** SPEC-31: el mismo diseño y/o contenido a toda la sala. */
  @Put(':id/display')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  display(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisplayDto,
    @Ip() ip: string,
  ) {
    return this.rooms.display(user, id, dto, ip || null);
  }
}
