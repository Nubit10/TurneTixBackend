import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { BlockedDevicesService } from './blocked-devices.service';
import { HistoryQueryDto } from './dto/history-query.dto';

/** Equipos bloqueados por PIN (SPEC-17). Solo el ADMIN: la sección es `adminOnly`. */
@ApiTags('Blocked devices')
@ApiBearerAuth()
@Controller('blocked-devices')
@RequireSection('blocked-devices')
export class BlockedDevicesController {
  constructor(private readonly blockedDevices: BlockedDevicesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  active(@GetUser() user: AuthenticatedUser) {
    return this.blockedDevices.active(user);
  }

  @Get('history')
  @Header('Cache-Control', 'no-store')
  history(@GetUser() user: AuthenticatedUser, @Query() query: HistoryQueryDto) {
    return this.blockedDevices.history(user, query.hours, query.limit);
  }

  @Post(':id/unlock')
  @HttpCode(HttpStatus.OK)
  unlock(
    @GetUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    return this.blockedDevices.unlock(user, id, ip || null);
  }
}
