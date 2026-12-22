import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AuthModule } from '../auth/auth.module';
import { CounterModule } from '../counter/counter.module';
import { OfficesModule } from '../offices/offices.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ServicesModule } from '../services/services.module';
import { IntegrationApiController } from './api/integration-api.controller';
import { ConnectorController } from './connector/connector.controller';
import { ConnectorService } from './connector/connector.service';
import { IntegrationConnector } from './connector/entities/integration-connector.entity';
import { CommandsService } from './core/commands.service';
import { IdempotencyService } from './core/idempotency.service';
import { IntegrationAuthService } from './core/integration-auth.service';
import { IntegrationDocsController } from './docs/integration-docs.controller';
import { IntegrationChange } from './entities/integration-change.entity';
import { IntegrationDelivery } from './entities/integration-delivery.entity';
import { IntegrationEvent } from './entities/integration-event.entity';
import { IntegrationRequest } from './entities/integration-request.entity';
import { Integration } from './entities/integration.entity';
import { IntegrationEventsService } from './events/integration-events.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';
import { WebhookDispatcherService } from './webhooks/webhook-dispatcher.service';
import { ConnectionsRegistry } from './ws/connections.registry';
import { IntegrationGateway } from './ws/integration.gateway';

/** Integraciones (SPEC-32): un núcleo y tres transportes. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Integration,
      IntegrationEvent,
      IntegrationDelivery,
      IntegrationRequest,
      IntegrationChange,
      IntegrationConnector,
    ]),
    AuthModule,
    AppointmentsModule,
    ServicesModule,
    ProfessionalsModule,
    OfficesModule,
    CounterModule,
    RealtimeModule,
  ],
  controllers: [
    IntegrationsController,
    IntegrationApiController,
    IntegrationDocsController,
    ConnectorController,
  ],
  providers: [
    IntegrationsService,
    IntegrationAuthService,
    IdempotencyService,
    CommandsService,
    IntegrationEventsService,
    WebhookDispatcherService,
    ConnectionsRegistry,
    IntegrationGateway,
    ConnectorService,
  ],
})
export class IntegrationsModule {}
