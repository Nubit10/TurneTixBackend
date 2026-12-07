import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { SECTION_CHANGE_PROFESSIONAL } from '../auth/interfaces/sections';
import { OptionalDayDto, TemporaryOfficeDto } from './dto/office-move.dto';
import { OfficeAssignmentsService } from './office-assignments.service';

/**
 * Consultorio temporal (SPEC-09). Todo pide la llave de cambiar profesional y,
 * en el service, además Citas o Agenda. No hay DELETE: cancelar conserva la
 * fila (y los días ya pasados).
 */
@ApiTags('Office assignments')
@Controller()
export class OfficeAssignmentsController {
  constructor(private readonly service: OfficeAssignmentsService) {}

  @Get('office-assignments')
  @RequireSection(SECTION_CHANGE_PROFESSIONAL)
  findAll(@GetUser() user: AuthenticatedUser, @Query() query: OptionalDayDto) {
    return this.service.findAll(user, query.date);
  }

  @Post('office-assignments/:id/cancel')
  @HttpCode(200)
  @RequireSection(SECTION_CHANGE_PROFESSIONAL)
  cancel(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.service.cancel(user, id, ip || null);
  }

  @Post('professionals/:id/temporary-office')
  @RequireSection(SECTION_CHANGE_PROFESSIONAL)
  createTemporary(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TemporaryOfficeDto,
    @Ip() ip: string,
  ) {
    return this.service.createTemporary(user, id, dto, ip || null);
  }
}
