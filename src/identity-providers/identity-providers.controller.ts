import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Ip,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { TestLoginDto } from './dto/test-login.dto';
import { IdentityProvidersService } from './identity-providers.service';

/**
 * Inicio de sesión con el sistema del negocio (SPEC-33). Uno por negocio. El
 * cuerpo del PUT se valida campo a campo (400 con `field`).
 */
@ApiTags('Identity provider')
@Controller('identity-provider')
export class IdentityProvidersController {
  constructor(private readonly providers: IdentityProvidersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  get(@GetUser() user: AuthenticatedUser) {
    return this.providers.get(user);
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  @ApiBody({ schema: { type: 'object' } })
  save(
    @GetUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
    @Ip() ip: string,
  ) {
    return this.providers.save(user, body, ip || null);
  }

  @Post('test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  test(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: TestLoginDto,
    @Ip() ip: string,
  ) {
    return this.providers.test(user, dto, ip || null);
  }
}
