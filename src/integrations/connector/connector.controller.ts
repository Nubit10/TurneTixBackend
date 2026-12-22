import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Ip,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { GetUser } from '../../auth/decorators/get-user.decorator';
import { RequireSection } from '../../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ConnectorService } from './connector.service';
import { ProfessionalLinkDto } from './dto/professional-link.dto';

/**
 * Panel: el conector que entra al sistema del negocio y trae la agenda
 * (SPEC-34). Uno por negocio (D3), por eso sin id en la ruta. El cuerpo se
 * valida campo a campo en `cleanConfig` (400 con `field`).
 */
@ApiTags('Integrations')
@Controller('integration-connector')
export class ConnectorController {
  constructor(private readonly connectors: ConnectorService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  get(@GetUser() user: AuthenticatedUser) {
    return this.connectors.get(user);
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
    return this.connectors.save(user, body, ip || null);
  }

  @Delete()
  @HttpCode(204)
  @RequireSection('integrations')
  remove(@GetUser() user: AuthenticatedUser, @Ip() ip: string) {
    return this.connectors.remove(user, ip || null);
  }

  /** "Probar": sin cuerpo, la configuración guardada; con cuerpo, esa (sin guardarla). */
  @Post('test')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  @ApiBody({ schema: { type: 'object' }, required: false })
  test(
    @GetUser() user: AuthenticatedUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.connectors.test(user, body);
  }

  @Post('sync')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  sync(@GetUser() user: AuthenticatedUser) {
    return this.connectors.syncNow(user);
  }

  /** SPEC-40 (D2): enlazar a mano un médico de Salud Plus con uno de DigiTurno. */
  @Put('professional-links')
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  link(
    @GetUser() user: AuthenticatedUser,
    @Body() body: ProfessionalLinkDto,
    @Ip() ip: string,
  ) {
    return this.connectors.linkProfessional(user, body, ip || null);
  }
}
