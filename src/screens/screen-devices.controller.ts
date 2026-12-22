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
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UpdateDeviceDto } from './dto/screen.dto';
import { ScreensService } from './screens.service';

/** Un aparato de un televisor (SPEC-38): nombre, voz y desvincular. */
@ApiTags('Screens')
@Controller('screen-devices')
export class ScreenDevicesController {
  constructor(private readonly screens: ScreensService) {}

  @Patch(':id')
  @Header('Cache-Control', 'no-store')
  @RequireSection('screens')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeviceDto,
    @Ip() ip: string,
  ) {
    return this.screens.updateDevice(user, id, dto, ip || null);
  }

  /** Desvincula ese aparato; los demás del televisor siguen. */
  @Delete(':id')
  @HttpCode(204)
  @RequireSection('screens')
  async remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    await this.screens.removeDevice(user, id, ip || null);
  }
}
