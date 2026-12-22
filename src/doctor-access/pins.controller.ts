import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
import { PinStateDto } from './dto/pin.dto';
import { PIN_SECTION, PinsService } from './pins.service';

/** "PIN de médicos" (SPEC-14). Cambiar el PIN pide además la llave de acción. */
@ApiTags('Professional PINs')
@Controller()
export class PinsController {
  constructor(private readonly pinsService: PinsService) {}

  @Get('professional-pins')
  @RequireSection(PIN_SECTION)
  list(@GetUser() user: AuthenticatedUser, @Ip() ip: string) {
    return this.pinsService.list(user, ip || null);
  }

  @Post('professionals/:id/pin')
  @RequireSection(PIN_SECTION)
  draw(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.pinsService.draw(user, id, ip || null);
  }

  /** SPEC-37 D3: 410, el PIN lo sortea el sistema. */
  @Put('professionals/:id/pin')
  @RequireSection(PIN_SECTION)
  write() {
    return this.pinsService.write();
  }

  /** SPEC-37 regla 11: "Generar los PIN nuevos" para los que tienen el viejo. */
  @Post('professional-pins/upgrade')
  @RequireSection(PIN_SECTION)
  upgradeAll(@GetUser() user: AuthenticatedUser, @Ip() ip: string) {
    return this.pinsService.upgradeAll(user, ip || null);
  }

  @Patch('professionals/:id/pin')
  @RequireSection(PIN_SECTION)
  setActive(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PinStateDto,
    @Ip() ip: string,
  ) {
    return this.pinsService.setActive(user, id, dto.isActive, ip || null);
  }

  @Delete('professionals/:id/pin')
  @HttpCode(204)
  @RequireSection(PIN_SECTION)
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.pinsService.remove(user, id, ip || null);
  }
}
