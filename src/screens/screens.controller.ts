import {
  Body,
  Controller,
  Delete,
  Get,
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
import { DisplayDto, PairScreenDto, UpdateScreenDto } from './dto/screen.dto';
import { ScreenPairingService } from './screen-pairing.service';
import { ScreensService } from './screens.service';

/**
 * Un televisor en el panel "Televisores" (SPEC-30 y 31). Crearlo va en su
 * sala: `POST /rooms/:id/screens`.
 */
@ApiTags('Screens')
@Controller('screens')
export class ScreensController {
  constructor(
    private readonly screens: ScreensService,
    private readonly pairing: ScreenPairingService,
  ) {}

  /** SPEC-38: los consultorios que ningún televisor muestra. */
  @Get('uncovered-offices')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  uncovered(@GetUser() user: AuthenticatedUser) {
    return this.screens.uncovered(user);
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
