import {
  Body,
  Controller,
  Delete,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UpdateDeskDto } from '../admissions/dto/admission.dto';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { RoomsService } from './rooms.service';

/** Las ventanillas de admisión de las salas (SPEC-36): editar y borrar. */
@ApiTags('Rooms')
@Controller('desks')
export class DesksController {
  constructor(private readonly rooms: RoomsService) {}

  @Patch(':id')
  @RequireSection('screens')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDeskDto,
    @Ip() ip: string,
  ) {
    return this.rooms.updateDesk(user, id, dto, ip || null);
  }

  @Delete(':id')
  @RequireSection('screens')
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.rooms.removeDesk(user, id, ip || null);
  }
}
