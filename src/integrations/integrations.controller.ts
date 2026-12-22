import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  CreateIntegrationDto,
  DeliveriesQueryDto,
  RotateSecretDto,
  UpdateIntegrationDto,
} from './dto/integration.dto';
import { IntegrationsService } from './integrations.service';

/** Panel: las conexiones del negocio con otros sistemas (SPEC-32). */
@ApiTags('Integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  list(@GetUser() user: AuthenticatedUser) {
    return this.integrations.findAll(user);
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  create(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateIntegrationDto,
    @Ip() ip: string,
  ) {
    return this.integrations.create(user, dto, ip || null);
  }

  @Patch(':id')
  @RequireSection('integrations')
  update(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateIntegrationDto,
    @Ip() ip: string,
  ) {
    return this.integrations.update(user, id, dto, ip || null);
  }

  @Post(':id/rotate-key')
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  rotateKey(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.integrations.rotateKey(user, id, ip || null);
  }

  @Post(':id/rotate-secrets')
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  rotateSecret(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RotateSecretDto,
    @Ip() ip: string,
  ) {
    return this.integrations.rotateSecret(user, id, dto, ip || null);
  }

  @Post(':id/test')
  @RequireSection('integrations')
  test(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.integrations.test(user, id);
  }

  @Get(':id/deliveries')
  @Header('Cache-Control', 'no-store')
  @RequireSection('integrations')
  deliveries(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeliveriesQueryDto,
  ) {
    return this.integrations.listDeliveries(user, id, query);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  @RequireSection('integrations')
  retry(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ) {
    return this.integrations.retryDelivery(user, id, deliveryId);
  }

  @Delete(':id')
  @RequireSection('integrations')
  remove(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.integrations.remove(user, id, ip || null);
  }
}
