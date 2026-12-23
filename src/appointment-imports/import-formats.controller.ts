import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { ImportFormatsService } from './import-formats.service';

/** Formatos de carga guardados (SPEC-49). Se crean al cargar un archivo. */
@ApiTags('Appointments')
@Controller('appointment-import-formats')
@Auth(UserRole.ADMIN)
export class ImportFormatsController {
  constructor(private readonly formatsService: ImportFormatsService) {}

  @Get()
  list(@GetUser() user: AuthenticatedUser) {
    return this.formatsService.list(user);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.formatsService.remove(user, id, ip || null);
  }
}
