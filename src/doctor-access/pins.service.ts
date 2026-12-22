import { RealtimeService } from '../realtime/realtime.service';
import {
  BadRequestException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, Not, Repository } from 'typeorm';
import { Appointment } from '../appointments/entities/appointment.entity';
import { todayIn } from '../appointments/helpers/local-time';
import { AppointmentStatus } from '../appointments/interfaces/appointment-status';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { assertAnySection } from '../auth/helpers/section-access';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  canAccessSection,
  SECTION_MANAGE_PINS,
} from '../auth/interfaces/sections';
import { Business } from '../businesses/entities/business.entity';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { effectiveNumber } from '../offices/helpers/office-number';
import { Professional } from '../professionals/entities/professional.entity';
import { PROFESSIONAL_NOT_FOUND } from '../professionals/professionals.service';
import { EVENTS } from '../security/interfaces/security-events';
import { SecretsService } from '../security/secrets.service';
import { SecurityEventsService } from '../security/security-events.service';
import {
  PIN_UNIQUE,
  ProfessionalPin,
} from './entities/professional-pin.entity';
import { ProfessionalSession } from './entities/professional-session.entity';
import { drawV2Pin, formatPin, MAX_DRAWS, v2PinInput } from './helpers/pin';

/** D3: el PIN ya no se escribe a mano. */
export const PIN_WRITE_GONE = 'Los PIN ahora los genera el sistema.';

export const PIN_SECTION = 'professional-pins';

/** Cierra en el acto las sesiones abiertas de un médico. */
export function revokeSessionsOf(
  manager: EntityManager,
  professionalId: string,
) {
  return manager.update(
    ProfessionalSession,
    { professionalId, revokedAt: IsNull() },
    { revokedAt: new Date() },
  );
}

/** La huella del PIN nuevo (SPEC-37): sin negocio, única en la plataforma. */
export function v2PinFingerprint(secrets: SecretsService, pin: string): string {
  return secrets.fingerprint(v2PinInput(pin));
}

/** La huella del PIN viejo (`v1`) dentro de su negocio. */
export function pinFingerprint(
  secrets: SecretsService,
  businessId: string,
  pin: string,
): string {
  return secrets.fingerprint(`pin-medico:${businessId}:${pin}`);
}

type EventType = (typeof EVENTS)[keyof typeof EVENTS];

/** "PIN de médicos" del administrador (SPEC-14). El PIN nunca va al registro. */
@Injectable()
export class PinsService {
  constructor(
    @InjectRepository(ProfessionalPin)
    private readonly pinRepository: Repository<ProfessionalPin>,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
  ) {}

  private get manager(): EntityManager {
    return this.pinRepository.manager;
  }

  /** Arriba quien atiende hoy (por número de consultorio); abajo, por nombre. */
  async list(user: AuthenticatedUser, ip: string | null) {
    assertAnySection(user, PIN_SECTION);
    const businessId = requireBusiness(user);
    const showValue = canAccessSection(
      user.role,
      user.sections,
      SECTION_MANAGE_PINS,
    );
    const { timeZone } = await this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
    const [professionals, pins, withPatients] = await Promise.all([
      this.manager.find(Professional, {
        where: { businessId },
        relations: { office: true },
      }),
      this.pinRepository.findBy({ businessId }),
      this.manager
        .createQueryBuilder(Appointment, 'a')
        .select('DISTINCT a.professionalId', 'id')
        .where('a.businessId = :businessId', { businessId })
        .andWhere('a.date = :date', { date: todayIn(timeZone) })
        .andWhere('a.status <> :cancelled', {
          cancelled: AppointmentStatus.CANCELLED,
        })
        .getRawMany<{ id: string }>(),
    ]);
    const today = new Set(withPatients.map((r) => r.id));
    const pinOf = new Map(pins.map((p) => [p.professionalId, p]));
    const number = (p: Professional) =>
      (p.office ? effectiveNumber(p.office) : null) ?? Number.MAX_SAFE_INTEGER;
    const sorted = [...professionals].sort(
      (a, b) =>
        Number(today.has(b.id)) - Number(today.has(a.id)) ||
        (today.has(a.id) ? number(a) - number(b) : 0) ||
        a.name.localeCompare(b.name, 'es'),
    );
    if (showValue && pins.length > 0)
      await this.securityEvents.record({
        ...signatureOf(user, ip),
        type: EVENTS.PIN_CONSULTADO,
        success: true,
        identifier: user.username,
      });
    return sorted.map((p) => {
      const pin = pinOf.get(p.id);
      return {
        professionalId: p.id,
        name: p.name,
        isActive: p.isActive,
        shift: p.shift,
        office: p.office?.name ?? null,
        attendsToday: today.has(p.id),
        pin: pin
          ? {
              isActive: pin.isActive,
              format: pin.format,
              value: showValue ? this.shown(pin) : null,
            }
          : null,
      };
    });
  }

  /** Sortea uno nuevo; el anterior deja de servir y su sesión se cierra. */
  async draw(user: AuthenticatedUser, id: string, ip: string | null) {
    const professional = await this.manageable(user, id);
    const pin = await this.drawFor(professional);
    await this.record(user, ip, EVENTS.PIN_ASIGNADO, professional);
    return { pin, format: 'v2' as const };
  }

  /**
   * "Generar los PIN nuevos" (SPEC-37, regla 11): a cada médico con PIN viejo
   * le sortea uno `AAA-999999`. Sus sesiones abiertas se cierran.
   */
  async upgradeAll(user: AuthenticatedUser, ip: string | null) {
    assertAnySection(user, PIN_SECTION);
    assertAnySection(user, SECTION_MANAGE_PINS);
    const businessId = requireBusiness(user);
    const old = await this.pinRepository.find({
      where: { businessId, format: 'v1' },
      relations: { professional: true },
    });
    let upgraded = 0;
    for (const row of old) {
      if (!row.professional) continue;
      await this.drawFor(row.professional, row.isActive);
      await this.record(user, ip, EVENTS.PIN_ASIGNADO, row.professional);
      upgraded += 1;
    }
    return { upgraded };
  }

  /** Sortea hasta dar con uno libre en TODA la plataforma (regla 7). */
  private async drawFor(
    professional: Professional,
    isActive = true,
  ): Promise<string> {
    for (let draw = 0; draw < MAX_DRAWS; draw += 1) {
      const pin = drawV2Pin(professional.name);
      // Le salió el de otro médico (la huella es única): otro sorteo.
      if (await this.put(professional, pin, isActive)) return formatPin(pin);
    }
    throw new BadRequestException(
      'No se pudo sortear un PIN libre. Vuelve a intentarlo.',
    );
  }

  /** El valor para dictarlo: `JPG-482193`, o los 6 dígitos del viejo. */
  private shown(pin: ProfessionalPin): string | null {
    const value = this.secrets.decrypt(pin.encrypted);
    return value ? formatPin(value) : null;
  }

  /** D3: ya no se escribe a mano (el "ya está en uso" delataría otros hospitales). */
  write(): never {
    throw new GoneException(PIN_WRITE_GONE);
  }

  async setActive(
    user: AuthenticatedUser,
    id: string,
    isActive: boolean,
    ip: string | null,
  ) {
    const professional = await this.manageable(user, id);
    const exists = await this.pinRepository.existsBy({ professionalId: id });
    if (!exists)
      throw new BadRequestException('Ese médico todavía no tiene PIN.');
    await this.manager.transaction(async (manager) => {
      await manager.update(
        ProfessionalPin,
        { professionalId: id },
        { isActive },
      );
      if (!isActive) await revokeSessionsOf(manager, id);
    });
    if (!isActive) this.realtime.closeDoctorChannels(id);
    await this.record(
      user,
      ip,
      isActive ? EVENTS.PIN_ACTIVADO : EVENTS.PIN_DESACTIVADO,
      professional,
    );
    return { isActive };
  }

  async remove(user: AuthenticatedUser, id: string, ip: string | null) {
    const professional = await this.manageable(user, id);
    await this.manager.transaction(async (manager) => {
      await manager.delete(ProfessionalPin, { professionalId: id });
      await revokeSessionsOf(manager, id);
    });
    this.realtime.closeDoctorChannels(id);
    await this.record(user, ip, EVENTS.PIN_ELIMINADO, professional);
  }

  /** La sección y además la llave (el administrador la tiene siempre). */
  private async manageable(
    user: AuthenticatedUser,
    id: string,
  ): Promise<Professional> {
    assertAnySection(user, PIN_SECTION);
    assertAnySection(user, SECTION_MANAGE_PINS);
    const professional = await this.manager.findOneBy(Professional, {
      id,
      businessId: requireBusiness(user),
    });
    if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
    return professional;
  }

  /** Pone el PIN y cierra sus sesiones; `false` si ya es de otro médico. */
  private async put(
    professional: Professional,
    pin: string,
    isActive = true,
  ): Promise<boolean> {
    const { id: professionalId, businessId } = professional;
    const fingerprint = v2PinFingerprint(this.secrets, pin);
    const taken = await this.pinRepository.existsBy({
      fingerprint,
      professionalId: Not(professionalId),
    });
    if (taken) return false;
    try {
      await this.manager.transaction(async (manager) => {
        await manager.upsert(
          ProfessionalPin,
          {
            professionalId,
            businessId,
            fingerprint,
            encrypted: this.secrets.encrypt(pin),
            format: 'v2',
            isActive,
          },
          ['professionalId'],
        );
        await revokeSessionsOf(manager, professionalId);
      });
      this.realtime.closeDoctorChannels(professionalId);
      return true;
    } catch (error) {
      // Otro lo tomó en medio: el índice único es la garantía.
      if (isUniqueViolation(error, PIN_UNIQUE)) return false;
      throw error;
    }
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    type: EventType,
    professional: Professional,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type,
      success: true,
      identifier: professional.name,
      detail: { professionalId: professional.id },
    });
  }
}
