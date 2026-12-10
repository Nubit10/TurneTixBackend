import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Not, Repository } from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import { DATE_MESSAGE } from '../appointments/dto/appointment-fields';
import {
  isValidDate,
  todayIn,
  wallClockOf,
} from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Business } from '../businesses/entities/business.entity';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { SettingsService } from '../settings/settings.service';
import { RecalculateShiftsDto } from './dto/recalculate-shifts.dto';
import { Professional } from './entities/professional.entity';
import { periodDays, usualShift } from './helpers/usual-shift';
import { Shift } from './interfaces/shift';

export interface ShiftChange {
  id: string;
  name: string;
  before: Shift;
  after: Shift;
}

export interface ShiftsRecalculation {
  from: string;
  to: string;
  daysLooked: number;
  professionalsReviewed: number;
  adjustments: ShiftChange[];
}

/**
 * La jornada HABITUAL de cada médico, deducida de sus citas
 * (`lib/citas/jornadas.ts`). La llama la carga del reporte (solo sus médicos y
 * sus días) y el botón "Recalcular jornadas" (SPEC-10).
 */
@Injectable()
export class UsualShiftsService {
  constructor(
    @InjectRepository(Professional)
    private readonly professionalRepository: Repository<Professional>,
    private readonly settingsService: SettingsService,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** `POST /professionals/shifts/recalculate`: sin periodo, los últimos 30 días. */
  async recalculateFor(
    user: AuthenticatedUser,
    dto: RecalculateShiftsDto,
    ip: string | null,
  ): Promise<ShiftsRecalculation> {
    const businessId = requireBusiness(user);
    const { timeZone } =
      await this.professionalRepository.manager.findOneOrFail(Business, {
        where: { id: businessId },
        select: { id: true, timeZone: true },
      });
    if ([dto.from, dto.to].some((d) => d !== undefined && !isValidDate(d)))
      throw new BadRequestException(DATE_MESSAGE);
    const period = periodDays(dto, todayIn(timeZone));
    if ('problem' in period) throw new BadRequestException(period.problem);
    const result = await this.recalculate(businessId, timeZone, period.days);
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.JORNADAS_RECALCULADAS,
      success: true,
      identifier: `${result.from}..${result.to}`,
      detail: {
        from: result.from,
        to: result.to,
        daysLooked: result.daysLooked,
        professionalsReviewed: result.professionalsReviewed,
        adjustments: result.adjustments.map(
          (a) => `${a.name}: ${a.before} -> ${a.after}`,
        ),
      },
    });
    return result;
  }

  /**
   * Sin `professionalIds`, todos los activos. Con ellos (la carga), también
   * los que no atienden: sus citas se guardaron y al activarlos su jornada ya
   * cuadra. `fixedShift` y médicos sin citas en el periodo no se tocan.
   */
  async recalculate(
    businessId: string,
    timeZone: string,
    days: readonly string[],
    professionalIds?: readonly string[],
  ): Promise<ShiftsRecalculation> {
    const sorted = [...days].sort();
    const result: ShiftsRecalculation = {
      from: sorted[0] ?? '',
      to: sorted[sorted.length - 1] ?? '',
      daysLooked: days.length,
      professionalsReviewed: 0,
      adjustments: [],
    };
    if (days.length === 0 || professionalIds?.length === 0) return result;

    const manager = this.professionalRepository.manager;
    const byIds = professionalIds ? { id: In([...professionalIds]) } : {};
    const [hours, appointments, professionals] = await Promise.all([
      this.settingsService.ofBusiness(businessId),
      manager.find(Appointment, {
        where: {
          businessId,
          date: In([...days]),
          status: Not(AppointmentStatus.CANCELLED),
          ...(professionalIds
            ? { professionalId: In([...professionalIds]) }
            : {}),
        },
        select: { professionalId: true, date: true, startsAt: true },
      }),
      this.professionalRepository.find({
        where: professionalIds
          ? { businessId, ...byIds }
          : { businessId, isActive: true },
        select: { id: true, name: true, shift: true, fixedShift: true },
      }),
    ]);
    result.professionalsReviewed = professionals.length;

    const timesOf = new Map<string, Map<string, string[]>>();
    for (const a of appointments) {
      const ofDay =
        timesOf.get(a.professionalId) ?? new Map<string, string[]>();
      timesOf.set(a.professionalId, ofDay);
      ofDay.set(a.date, [
        ...(ofDay.get(a.date) ?? []),
        wallClockOf(a.startsAt, timeZone).time,
      ]);
    }

    const byShift = new Map<Shift, string[]>();
    for (const p of professionals) {
      if (p.fixedShift) continue;
      const after = usualShift(timesOf.get(p.id) ?? new Map(), hours);
      if (!after || after === p.shift) continue;
      byShift.set(after, [...(byShift.get(after) ?? []), p.id]);
      result.adjustments.push({
        id: p.id,
        name: p.name,
        before: p.shift,
        after,
      });
    }

    if (byShift.size > 0)
      await manager.transaction(async (tx) => {
        for (const [shift, ids] of byShift)
          await tx.update(Professional, { businessId, id: In(ids) }, { shift });
      });
    result.adjustments.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    return result;
  }
}
