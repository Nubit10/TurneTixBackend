import {
  Body,
  Controller,
  Delete,
  Header,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  CreateScreenDto,
  DisplayDto,
  FloorDisplayDto,
  PairNewScreenDto,
  PairScreenDto,
  ScreenOrderDto,
  UpdateScreenDto,
} from './dto/screen.dto';
import { ScreenPairingService } from './screen-pairing.service';
import { ScreensService } from './screens.service';

/** Los televisores en el panel «Salas y televisores» (SPEC-30, 31 y 62). */
@ApiTags('Screens')
@Controller('screens')
export class ScreensController {
  constructor(
    private readonly screens: ScreensService,
    private readonly pairing: ScreenPairingService,
  ) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateScreenDto,
    @Ip() ip: string,
  ) {
    return this.screens.create(user, dto, ip || null);
  }

  /** SPEC-37: crea el televisor y lo vincula con el código que muestra. */
  @Post('pair')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  pairNew(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: PairNewScreenDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.pairing.pairNew(user, dto, ip || null, response);
  }

  /** Los televisores de un piso, en su orden nuevo. */
  @Put('order')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  order(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: ScreenOrderDto,
    @Ip() ip: string,
  ) {
    return this.screens.order(user, dto, ip || null);
  }

  /** SPEC-31: el mismo diseño y/o contenido a todo un piso. */
  @Put('display')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  displayFloor(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: FloorDisplayDto,
    @Ip() ip: string,
  ) {
    return this.screens.displayFloor(user, dto, ip || null);
  }

  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateScreenDto,
    @Ip() ip: string,
  ) {
    return this.screens.update(user, id, dto, ip || null);
  }

  @Post(':id/pin')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  newPin(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.screens.newPin(user, id, ip || null);
  }

  /** SPEC-37/38: agrega un aparato a este televisor con el código que muestra. */
  @Post(':id/pair')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  pair(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PairScreenDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.pairing.pairToScreen(
      user,
      id,
      dto.code,
      ip || null,
      response,
      dto.name,
    );
  }

  /** Desvincula TODOS sus aparatos; el televisor y su PIN quedan. */
  @Post(':id/unlink')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  unlink(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.screens.unlink(user, id, ip || null);
  }

  /** SPEC-31: diseño y/o contenido. */
  @Put(':id/display')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  display(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DisplayDto,
    @Ip() ip: string,
  ) {
    return this.screens.displayOne(user, id, dto, ip || null);
  }

  /** Borra el televisor y corta sus aparatos. */
  @Delete(':id')
  @RequireSection('screens')
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.screens.remove(user, id, ip || null);
  }
}
