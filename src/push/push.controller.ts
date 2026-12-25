import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { UserRole } from '../auth/interfaces/user-role';
import { PushDeviceDto } from './dto/push-device.dto';
import { PushService } from './push.service';

/** Los equipos del dueño que reciben avisos (SPEC-55). */
@ApiTags('Push')
@Controller('platform/push')
@Auth(UserRole.SUPER_ADMIN)
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get()
  status(@GetUser('id') userId: string) {
    return this.push.status(userId);
  }

  @Post('devices')
  add(@GetUser('id') userId: string, @Body() dto: PushDeviceDto) {
    return this.push.add(userId, dto);
  }

  @Delete('devices/:id')
  @HttpCode(204)
  remove(
    @GetUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.push.remove(userId, id);
  }

  @Post('test')
  @HttpCode(200)
  test(@GetUser('id') userId: string) {
    return this.push.test(userId);
  }
}
