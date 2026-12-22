import {
  Controller,
  Get,
  Header,
  Headers,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ScreenPairingService } from './screen-pairing.service';

const DEVICE_HEADER = 'x-device-id';
const SECRET_HEADER = 'x-pairing-secret';

function deviceOf(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return /^[A-Za-z0-9_-]{8,100}$/.test(trimmed) ? trimmed : null;
}

/**
 * El televisor sin vincular (SPEC-37): pide su código y pregunta si ya lo
 * vincularon. Público a propósito: todavía no tiene sesión.
 */
@ApiTags('Screens')
@Controller('screens/pairing')
export class ScreenPairingController {
  constructor(private readonly pairing: ScreenPairingService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiHeader({ name: DEVICE_HEADER, required: false })
  request(
    @Headers(DEVICE_HEADER) device: string | undefined,
    @Headers('user-agent') agent: string | undefined,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.pairing.request(
      { device: deviceOf(device), ip: ip || null, agent: agent ?? null },
      response,
    );
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiHeader({ name: SECRET_HEADER, required: true })
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers(SECRET_HEADER) secret: string | undefined,
  ) {
    return this.pairing.status(id, secret);
  }
}
