import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import type { SupportHoursDto } from './dto/support-hours.dto';
import {
  SUPPORT_HOURS_ID,
  SupportHours,
} from './entities/support-hours.entity';
import {
  FIRST_SUPPORT_HOURS,
  hoursText,
  type SupportHoursConfig,
  supportHoursProblem,
  supportSchedule,
  type SupportSchedule,
  tidySupportHours,
} from './helpers/support-hours';

/** El horario de atención que fija el dueño (SPEC-58). */
@Injectable()
export class SupportHoursService {
  constructor(
    @InjectRepository(SupportHours)
    private readonly hours: Repository<SupportHours>,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Se lee cada vez: es una fila, y un cambio rige en el acto. */
  private async config(): Promise<SupportHoursConfig> {
    const saved = await this.hours.findOneBy({ id: SUPPORT_HOURS_ID });
    return tidySupportHours(saved ?? FIRST_SUPPORT_HOURS);
  }

  async schedule(): Promise<SupportSchedule> {
    return supportSchedule(await this.config());
  }

  /** Si un aviso que sale ahora suena (regla 7). */
  async ringsNow(): Promise<boolean> {
    const config = await this.config();
    return config.ringOffHours || supportSchedule(config).attending;
  }

  async read() {
    const config = await this.config();
    return { ...config, schedule: supportSchedule(config) };
  }

  async save(user: AuthenticatedUser, dto: SupportHoursDto, ip: string | null) {
    const problem = supportHoursProblem(dto);
    if (problem) throw new BadRequestException(problem);
    const before = await this.config();
    const after = tidySupportHours(dto);
    await this.hours.save({ id: SUPPORT_HOURS_ID, ...after });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.HORARIO_DE_SOPORTE_ACTUALIZADO,
      success: true,
      identifier: hoursText(after).slice(0, 200),
      detail: { antes: before, ahora: after },
    });
    return this.read();
  }
}
