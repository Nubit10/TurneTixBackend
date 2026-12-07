import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { canAccessSection } from '../auth/interfaces/sections';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import { UpdateCloseRulesDto } from './dto/update-close-rules.dto';
import { UpdateSettingsDto } from './dto/update-settings.dto';
import { BusinessSettings } from './entities/business-settings.entity';
import { initialSettingsRow } from './helpers/initial-settings';
import { storedSectionNames, validSectionNames } from './helpers/section-names';
import {
  cutoffProblem,
  endAfterCutoffProblem,
  shiftProblem,
} from './helpers/shifts';

export const SETTINGS_CHANGED_MEANWHILE =
  'Otro administrador cambió la configuración mientras tenías esta pantalla abierta. Vuelve a cargarla y repite tu cambio para no deshacer el suyo.';
const ONLY_ADMIN =
  'Solo el administrador puede cambiar los ajustes del sistema.';

/** Lo que el PUT de ajustes puede cambiar (sin `version`). */
type SettingsChanges = Partial<
  Pick<
    BusinessSettings,
    | 'soundEnabled'
    | 'volume'
    | 'footerMessage'
    | 'appointmentMinutes'
    | 'morningStart'
    | 'morningEnd'
    | 'afternoonStart'
    | 'afternoonEnd'
    | 'sectionNames'
  >
>;

/** Ajustes de cada negocio (SPEC-07). */
@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    @InjectRepository(BusinessSettings)
    private readonly settingsRepository: Repository<BusinessSettings>,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  async findMine(user: AuthenticatedUser) {
    return toPublicSettings(await this.ofBusiness(requireBusiness(user)));
  }

  async update(
    user: AuthenticatedUser,
    dto: UpdateSettingsDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const current = await this.ofBusiness(businessId);
    const { version: seen, ...received } = dto;
    const changes = this.allowedChanges(user, received);

    try {
      // Aviso temprano; el cierre de verdad es la escritura condicionada.
      if (seen !== current.version)
        throw new ConflictException(SETTINGS_CHANGED_MEANWHILE);
      if (changes.sectionNames !== undefined)
        changes.sectionNames = validSectionNames(changes.sectionNames);

      const next = { ...current, ...changes };
      const problem =
        shiftProblem(next) ?? endAfterCutoffProblem(changes, current, current);
      if (problem) throw new BadRequestException(problem);

      const result = await this.settingsRepository
        .createQueryBuilder()
        .update(BusinessSettings)
        .set({ ...changes, version: () => '"version" + 1' })
        .where('"businessId" = :businessId AND "version" = :seen', {
          businessId,
          seen,
        })
        .execute();
      if (!result.affected)
        throw new ConflictException(SETTINGS_CHANGED_MEANWHILE);
    } catch (error) {
      // Dejar el negocio sin franjas para agendar tiene que quedar escrito,
      // aunque se haya impedido.
      if (error instanceof HttpException)
        await this.record(user, ip, false, {
          motivo: error.message,
          changes: changedFields(publicChanges(current), changes),
        });
      if (error instanceof HttpException) throw error;
      handleDBErrors(error, this.logger);
    }

    const saved = await this.ofBusiness(businessId);
    await this.record(user, ip, true, {
      changes: changedFields(publicChanges(current), changes),
    });
    return toPublicSettings(saved);
  }

  async closeRules(user: AuthenticatedUser) {
    return toPublicCloseRules(await this.ofBusiness(requireBusiness(user)));
  }

  async updateCloseRules(
    user: AuthenticatedUser,
    dto: UpdateCloseRulesDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const current = await this.ofBusiness(businessId);
    const problem = cutoffProblem(dto, current);
    if (problem) throw new BadRequestException(problem);

    const before = toPublicCloseRules(current);
    await this.settingsRepository.update(
      { businessId },
      {
        morningCutoff: dto.morningCutoff,
        afternoonCutoff: dto.afternoonCutoff,
        closeGraceMinutes: dto.closeGraceMinutes,
        closeRulesUpdatedBy: user.id,
        closeRulesUpdatedAt: new Date(),
      },
    );
    const saved = toPublicCloseRules(await this.ofBusiness(businessId));
    await this.record(user, ip, true, {
      closeRules: changedFields(
        {
          morningCutoff: before.morningCutoff,
          afternoonCutoff: before.afternoonCutoff,
          closeGraceMinutes: before.closeGraceMinutes,
        },
        dto,
      ),
    });
    return saved;
  }

  /** Para pintar el menú: cualquier cuenta del negocio. */
  async sectionNames(user: AuthenticatedUser) {
    const settings = await this.ofBusiness(requireBusiness(user));
    return storedSectionNames(settings.sectionNames);
  }

  /** La fila del negocio; los que existían antes de SPEC-07 la reciben aquí. */
  async ofBusiness(businessId: string): Promise<BusinessSettings> {
    const found = await this.settingsRepository.findOneBy({ businessId });
    if (found) return found;
    const business = await this.settingsRepository.manager.findOneByOrFail(
      Business,
      { id: businessId },
    );
    await this.settingsRepository
      .createQueryBuilder()
      .insert()
      .into(BusinessSettings)
      .values(initialSettingsRow(businessId, business.name))
      .orIgnore()
      .execute();
    return this.settingsRepository.findOneByOrFail({ businessId });
  }

  /** La crea dentro de la transacción que crea el negocio. */
  static createFor(manager: EntityManager, business: Business) {
    return manager.insert(
      BusinessSettings,
      initialSettingsRow(business.id, business.name),
    );
  }

  /**
   * Con Ajustes (`settings`, solo ADMIN) se cambia todo. Con solo Pantalla
   * (`display`) únicamente el volumen: lo demás se descarta, porque la
   * pantalla manda el objeto entero.
   */
  private allowedChanges(
    user: AuthenticatedUser,
    received: Omit<UpdateSettingsDto, 'version'>,
  ): SettingsChanges {
    // Solo lo que vino: un campo `undefined` del DTO pisaría el guardado.
    if (canAccessSection(user.role, user.sections, 'settings'))
      return Object.fromEntries(
        Object.entries(received).filter(([, value]) => value !== undefined),
      );
    if (received.volume === undefined) throw new ForbiddenException(ONLY_ADMIN);
    return { volume: received.volume };
  }

  private record(
    user: AuthenticatedUser,
    ip: string | null,
    success: boolean,
    detail: Record<string, unknown>,
  ) {
    return this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONFIGURACION_ACTUALIZADA,
      success,
      detail,
    });
  }
}

function publicChanges(settings: BusinessSettings) {
  const { version, updatedAt, ...rest } = toPublicSettings(settings);
  void version;
  void updatedAt;
  return rest;
}

export function toPublicSettings(settings: BusinessSettings) {
  return {
    soundEnabled: settings.soundEnabled,
    volume: settings.volume,
    footerMessage: settings.footerMessage,
    appointmentMinutes: settings.appointmentMinutes,
    morningStart: settings.morningStart,
    morningEnd: settings.morningEnd,
    afternoonStart: settings.afternoonStart,
    afternoonEnd: settings.afternoonEnd,
    sectionNames: storedSectionNames(settings.sectionNames),
    version: settings.version,
    updatedAt: settings.updatedAt,
  };
}

function toPublicCloseRules(settings: BusinessSettings) {
  return {
    morningCutoff: settings.morningCutoff,
    afternoonCutoff: settings.afternoonCutoff,
    closeGraceMinutes: settings.closeGraceMinutes,
    updatedAt: settings.closeRulesUpdatedAt,
  };
}
