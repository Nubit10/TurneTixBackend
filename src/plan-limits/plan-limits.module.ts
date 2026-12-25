import { Module } from '@nestjs/common';
import { PlanLimitsService } from './plan-limits.service';

/** Lo que el plan deja crear (SPEC-56). Aparte de `PlatformModule` para que lo usen usuarios, consultorios y televisores. */
@Module({ providers: [PlanLimitsService], exports: [PlanLimitsService] })
export class PlanLimitsModule {}
