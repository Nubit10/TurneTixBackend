import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthService } from '../auth/auth.service';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { MySitesService } from './my-sites.service';

/** Lo que el dueño de la institución ve de sus sedes y de su plan (SPEC-56). */
@ApiTags('My sites')
@Controller()
@Auth(UserRole.ADMIN)
export class MySitesController {
  constructor(
    private readonly mySites: MySitesService,
    private readonly auth: AuthService,
  ) {}

  @Get('my-sites')
  sites(@GetUser() user: AuthenticatedUser) {
    return this.mySites.read(user);
  }

  @Post('my-sites/:businessId/enter')
  @HttpCode(HttpStatus.OK)
  enter(
    @GetUser() user: AuthenticatedUser,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Ip() ip: string,
  ) {
    return this.auth.enterSite(user, businessId, ip || null);
  }

  @Get('my-plan')
  plan(@GetUser() user: AuthenticatedUser) {
    return this.mySites.plan(user);
  }
}
