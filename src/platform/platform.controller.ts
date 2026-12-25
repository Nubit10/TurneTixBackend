import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/decorators/auth.decorator';
import { GetUser } from '../auth/decorators/get-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { ClientsService } from './clients.service';
import {
  CreateClientDto,
  CreateSiteDto,
  ListClientsDto,
  UpdateClientDto,
  UpdateSiteDto,
} from './dto/client.dto';
import {
  CreatePaymentDto,
  ListPaymentsDto,
  VoidPaymentDto,
} from './dto/payment.dto';
import {
  BillingSettingsDto,
  CreatePlanDto,
  UpdatePlanDto,
} from './dto/plan.dto';
import {
  CreatePlatformUserDto,
  ListPlatformUsersDto,
  UpdatePlatformUserDto,
} from './dto/platform-user.dto';
import { OverviewService } from './overview.service';
import { PaymentsService } from './payments.service';
import { PlansService } from './plans.service';
import { PlatformUsersService } from './platform-users.service';

/** El panel del dueño de Turnetix (SPEC-56). */
@ApiTags('Platform')
@Controller('platform')
@Auth(UserRole.SUPER_ADMIN)
export class PlatformController {
  constructor(
    private readonly overview: OverviewService,
    private readonly clients: ClientsService,
    private readonly plans: PlansService,
    private readonly payments: PaymentsService,
    private readonly users: PlatformUsersService,
  ) {}

  @Get('overview')
  summary() {
    return this.overview.read();
  }

  // --- Clientes y sedes ---

  @Get('clients')
  listClients(@Query() query: ListClientsDto) {
    return this.clients.findAll(query);
  }

  @Post('clients')
  createClient(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreateClientDto,
    @Ip() ip: string,
  ) {
    return this.clients.create(user, dto, ip || null);
  }

  @Get('clients/:id')
  client(@Param('id', ParseUUIDPipe) id: string) {
    return this.clients.findOne(id);
  }

  @Patch('clients/:id')
  updateClient(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateClientDto,
    @Ip() ip: string,
  ) {
    return this.clients.update(user, id, dto, ip || null);
  }

  @Post('clients/:id/suspend')
  @HttpCode(HttpStatus.OK)
  suspend(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.clients.suspend(user, id, ip || null);
  }

  @Post('clients/:id/resume')
  @HttpCode(HttpStatus.OK)
  resume(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
  ) {
    return this.clients.resume(user, id, ip || null);
  }

  @Post('clients/:id/sites')
  createSite(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSiteDto,
    @Ip() ip: string,
  ) {
    return this.clients.createSite(user, id, dto, ip || null);
  }

  @Patch('sites/:id')
  updateSite(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSiteDto,
    @Ip() ip: string,
  ) {
    return this.clients.updateSite(user, id, dto, ip || null);
  }

  // --- Pagos ---

  @Get('payments')
  listPayments(@Query() query: ListPaymentsDto) {
    return this.payments.findAll(query);
  }

  @Post('clients/:id/payments')
  createPayment(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePaymentDto,
    @Ip() ip: string,
  ) {
    return this.payments.create(user, id, dto, ip || null);
  }

  @Post('payments/:id/void')
  @HttpCode(HttpStatus.OK)
  voidPayment(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidPaymentDto,
    @Ip() ip: string,
  ) {
    return this.payments.void(user, id, dto.reason, ip || null);
  }

  // --- Planes ---

  @Get('plans')
  listPlans() {
    return this.plans.read();
  }

  @Post('plans')
  createPlan(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreatePlanDto,
    @Ip() ip: string,
  ) {
    return this.plans.create(user, dto, ip || null);
  }

  @Patch('plans/:id')
  updatePlan(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlanDto,
    @Ip() ip: string,
  ) {
    return this.plans.update(user, id, dto, ip || null);
  }

  @Put('billing-settings')
  billing(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: BillingSettingsDto,
    @Ip() ip: string,
  ) {
    return this.plans.updateSettings(user, dto, ip || null);
  }

  // --- Usuarios de todos los clientes ---

  @Get('users')
  listUsers(@Query() query: ListPlatformUsersDto) {
    return this.users.findAll(query);
  }

  @Post('users')
  createUser(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: CreatePlatformUserDto,
    @Ip() ip: string,
  ) {
    return this.users.create(user, dto, ip || null);
  }

  @Patch('users/:id')
  updateUser(
    @GetUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlatformUserDto,
    @Ip() ip: string,
  ) {
    return this.users.update(user, id, dto, ip || null);
  }
}
