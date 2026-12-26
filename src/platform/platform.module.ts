import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BusinessesModule } from '../businesses/businesses.module';
import { PlanLimitsModule } from '../plan-limits/plan-limits.module';
import { PushModule } from '../push/push.module';
import { UsersModule } from '../users/users.module';
import { ClientReaderService } from './client-reader.service';
import { ClientsService } from './clients.service';
import { BillingSettings } from './entities/billing-settings.entity';
import { Organization } from './entities/organization.entity';
import { Payment } from './entities/payment.entity';
import { Plan } from './entities/plan.entity';
import { ExpiryNoticesJob } from './expiry-notices.job';
import { MySitesController } from './my-sites.controller';
import { MySitesService } from './my-sites.service';
import { OverviewService } from './overview.service';
import { OwnersService } from './owners.service';
import { PaymentsService } from './payments.service';
import { PlansService } from './plans.service';
import { PlatformUsersService } from './platform-users.service';
import { PlatformController } from './platform.controller';

/** Clientes, planes, pagos y sedes (SPEC-56). */
@Module({
  controllers: [PlatformController, MySitesController],
  providers: [
    ClientReaderService,
    ClientsService,
    ExpiryNoticesJob,
    MySitesService,
    OverviewService,
    OwnersService,
    PaymentsService,
    PlansService,
    PlatformUsersService,
  ],
  imports: [
    TypeOrmModule.forFeature([Organization, Plan, Payment, BillingSettings]),
    AuthModule,
    BusinessesModule,
    PlanLimitsModule,
    PushModule,
    UsersModule,
  ],
})
export class PlatformModule {}
