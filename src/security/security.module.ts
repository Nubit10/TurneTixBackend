import { Global, Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecurityEvent } from './entities/security-event.entity';
import { IpThrottleGuard } from './guards/ip-throttle.guard';
import { HeavyQueriesService } from './heavy-queries.service';
import { RateLimiter } from './helpers/rate-limiter';
import { PersonThrottleInterceptor } from './interceptors/person-throttle.interceptor';
import { SecretsService } from './secrets.service';
import { SecurityEventsService } from './security-events.service';

/**
 * Auditoría y seguridad (SPEC-03). Global: cualquier módulo inyecta el
 * registro de eventos, el limitador, el freno de consultas pesadas y el
 * cifrado sin importarlo. Registra además el freno general de la API.
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([SecurityEvent])],
  providers: [
    { provide: RateLimiter, useFactory: () => new RateLimiter() },
    SecurityEventsService,
    HeavyQueriesService,
    SecretsService,
    { provide: APP_GUARD, useClass: IpThrottleGuard },
    { provide: APP_INTERCEPTOR, useClass: PersonThrottleInterceptor },
  ],
  exports: [
    RateLimiter,
    SecurityEventsService,
    HeavyQueriesService,
    SecretsService,
  ],
})
export class SecurityModule {}
