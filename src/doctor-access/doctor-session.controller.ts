import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Ip,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { GetDoctor } from './decorators/get-doctor.decorator';
import {
  type DoctorSession,
  DoctorSessionService,
} from './doctor-session.service';
import { DoctorLoginDto } from './dto/pin.dto';
import { DoctorSessionGuard } from './guards/doctor-session.guard';

const DEVICE_HEADER = 'x-device-id';

/** El identificador del equipo (D2): corto y sin nada raro, o ninguno. */
function deviceOf(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return /^[A-Za-z0-9_-]{8,100}$/.test(trimmed) ? trimmed : null;
}

/** La entrada del médico con su PIN y su sesión (SPEC-14). Sin cuenta del personal. */
@ApiTags('Doctor session')
@ApiHeader({ name: DEVICE_HEADER, required: false })
@Controller('doctor')
export class DoctorSessionController {
  constructor(private readonly sessions: DoctorSessionService) {}

  @Get('session/lock')
  lock(
    @Headers(DEVICE_HEADER) device: string | undefined,
    @Ip() ip: string,
    @Query('businessCode') businessCode?: string,
  ) {
    return this.sessions.lock(deviceOf(device), ip || null, businessCode);
  }

  @Post('session')
  login(
    @Body() dto: DoctorLoginDto,
    @Headers(DEVICE_HEADER) device: string | undefined,
    @Headers('user-agent') agent: string | undefined,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.sessions.login(
      dto,
      { device: deviceOf(device), ip: ip || null, agent: agent ?? null },
      response,
    );
  }

  @Get('session')
  @ApiBearerAuth()
  @UseGuards(DoctorSessionGuard)
  me(@GetDoctor() doctor: DoctorSession) {
    return {
      professional: {
        id: doctor.professionalId,
        name: doctor.name,
        businessId: doctor.businessId,
      },
    };
  }

  @Post('activity')
  @HttpCode(204)
  @ApiBearerAuth()
  @UseGuards(DoctorSessionGuard)
  activity(@GetDoctor() doctor: DoctorSession) {
    return this.sessions.touch(doctor);
  }

  @Delete('session')
  @HttpCode(204)
  @ApiBearerAuth()
  @UseGuards(DoctorSessionGuard)
  logout(@GetDoctor() doctor: DoctorSession) {
    return this.sessions.logout(doctor);
  }
}
