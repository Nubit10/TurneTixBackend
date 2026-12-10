import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Ip,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { LinkScreenDto } from './dto/screen.dto';
import { ScreenLinkService } from './screen-link.service';

const DEVICE_HEADER = 'x-device-id';

/** El identificador del equipo (como SPEC-14 D2): corto y sin nada raro, o ninguno. */
function deviceOf(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return /^[A-Za-z0-9_-]{8,100}$/.test(trimmed) ? trimmed : null;
}

/** La puerta del televisor: pública a propósito, todavía no tiene sesión. */
@ApiTags('Screens')
@ApiHeader({ name: DEVICE_HEADER, required: false })
@Controller('screens')
export class ScreenLinkController {
  constructor(private readonly link: ScreenLinkService) {}

  @Get('link')
  @Header('Cache-Control', 'no-store')
  lock(
    @Headers(DEVICE_HEADER) device: string | undefined,
    @Query('businessCode') businessCode?: string,
  ) {
    return this.link.lock(deviceOf(device), businessCode);
  }

  @Post('link')
  @Header('Cache-Control', 'no-store')
  linkScreen(
    @Body() dto: LinkScreenDto,
    @Headers(DEVICE_HEADER) device: string | undefined,
    @Headers('user-agent') agent: string | undefined,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.link.link(
      dto,
      { device: deviceOf(device), ip: ip || null, agent: agent ?? null },
      response,
    );
  }

  @Get('app-version')
  appVersion() {
    return this.link.appVersion();
  }
}
