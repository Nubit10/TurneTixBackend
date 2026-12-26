import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { requireBusiness, signatureOf } from '../auth/helpers/business-scope';
import { functionsByDesk } from '../admissions/helpers/desk-functions';
import { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { canAccessSection } from '../auth/interfaces/sections';
import { Business } from '../businesses/entities/business.entity';
import { handleDBErrors } from '../common/helpers/handle-db-errors';
import { changedFields } from '../security/helpers/changed-fields';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import type { UpdateBoardSettingsDto } from '../board/dto/board-settings.dto';
import {
  abbreviationsProblem,
  backgroundProblem,
  type BoardColumn,
  columnsProblem,
  FIELDS,
  storedAbbreviations,
  storedColumns,
} from '../board/helpers/board-columns';
import { Office } from '../offices/entities/office.entity';
import { officeOnScreen } from '../offices/helpers/office-number';
import { backgroundKindOf } from '../media/helpers/media';
import { RealtimeService } from '../realtime/realtime.service';
import { Service } from '../services/entities/service.entity';
import type { VoiceAudio } from '../voice/engine/encoder';
import { VoiceUnavailable } from '../voice/engine/process';
import {
  NO_SERVER_VOICE,
  VoiceEngineService,
} from '../voice/voice-engine.service';
import type {
  UpdateVoiceSettingsDto,
  VoiceSettingsDto,
} from './dto/voice-settings.dto';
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
import {
  callText,
  cleanVoice,
  EXAMPLE_SLOT,
  storedVoice,
  VOICE_PIECES,
  voiceIdOf,
  voicePreviews,
  voiceProblem,
  type VoiceSettings,
} from './helpers/voice';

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
    private readonly realtime: RealtimeService,
    private readonly serverVoice: VoiceEngineService,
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

  // --- La cartelera (SPEC-19) ---

  async boardSettings(user: AuthenticatedUser) {
    return toPublicBoardSettings(await this.ofBusiness(requireBusiness(user)));
  }

  async updateBoard(
    user: AuthenticatedUser,
    dto: UpdateBoardSettingsDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const current = await this.ofBusiness(businessId);
    const columns: BoardColumn[] = dto.columns.map((c) => ({
      field: c.field,
      title: c.title.trim(),
      active: c.active,
      ...(c.serviceIcon !== undefined ? { serviceIcon: c.serviceIcon } : {}),
      ...(c.show ? { show: c.show } : {}),
      ...(c.showByOffice && Object.keys(c.showByOffice).length
        ? { showByOffice: c.showByOffice }
        : {}),
    }));
    const abbreviations = dto.abbreviations.map((a) => ({
      name: a.name.trim(),
      short: a.short.trim(),
    }));
    const background = dto.background.trim();
    const offices = await this.settingsRepository.manager.find(Office, {
      where: { businessId },
      select: { id: true },
    });
    const problem =
      columnsProblem(columns, new Set(offices.map((o) => o.id))) ??
      abbreviationsProblem(abbreviations) ??
      backgroundProblem(background);
    if (problem) throw new BadRequestException(problem);
    if (dto.version !== current.version)
      throw new ConflictException(SETTINGS_CHANGED_MEANWHILE);

    const result = await this.settingsRepository
      .createQueryBuilder()
      .update(BusinessSettings)
      .set({
        boardColumns: () => ':columns::jsonb',
        abbreviations: () => ':abbreviations::jsonb',
        background,
        version: () => '"version" + 1',
      })
      .setParameters({
        columns: JSON.stringify(columns),
        abbreviations: JSON.stringify(abbreviations),
      })
      .where('"businessId" = :businessId AND "version" = :seen', {
        businessId,
        seen: dto.version,
      })
      .execute();
    if (!result.affected)
      throw new ConflictException(SETTINGS_CHANGED_MEANWHILE);

    const before = toPublicBoardSettings(current);
    await this.record(user, ip, true, {
      cartelera: changedFields(
        {
          columnas: before.columns,
          abreviaturas: before.abbreviations,
          fondo: before.background,
        },
        { columnas: columns, abreviaturas: abbreviations, fondo: background },
      ),
    });
    return toPublicBoardSettings(await this.ofBusiness(businessId));
  }

  // --- La voz del llamado (SPEC-22) ---

  async voiceSettings(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const settings = await this.ofBusiness(businessId);
    const voice = storedVoice(settings.voice);
    return this.publicVoice(businessId, voice, settings.version);
  }

  async updateVoice(
    user: AuthenticatedUser,
    dto: UpdateVoiceSettingsDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const current = await this.ofBusiness(businessId);
    const voice = await this.validVoice(businessId, dto);
    if (dto.version !== current.version)
      throw new ConflictException(SETTINGS_CHANGED_MEANWHILE);

    const result = await this.settingsRepository
      .createQueryBuilder()
      .update(BusinessSettings)
      .set({ voice: () => ':voice::jsonb', version: () => '"version" + 1' })
      .setParameters({ voice: JSON.stringify(voice) })
      .where('"businessId" = :businessId AND "version" = :seen', {
        businessId,
        seen: dto.version,
      })
      .execute();
    if (!result.affected)
      throw new ConflictException(SETTINGS_CHANGED_MEANWHILE);

    await this.record(user, ip, true, {
      cambio: 'voz',
      changes: changedFields({ ...storedVoice(current.voice) }, { ...voice }),
    });
    const saved = await this.ofBusiness(businessId);
    return this.publicVoice(
      businessId,
      storedVoice(saved.voice),
      saved.version,
    );
  }

  /** Regla 10: lo que se diría con lo que está en pantalla, sin guardar. */
  async previewVoice(user: AuthenticatedUser, dto: VoiceSettingsDto) {
    const businessId = requireBusiness(user);
    const voice = await this.validVoice(businessId, dto);
    const { services, offices } = await this.voiceCatalog(businessId);
    return { previews: voicePreviews(voice, services, offices) };
  }

  /** Regla 11 (D3): suena en todos los canales del negocio, con el ejemplo. */
  async testVoice(
    user: AuthenticatedUser,
    dto: VoiceSettingsDto,
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const voice = await this.validVoice(businessId, dto);
    this.realtime.publish(businessId, {
      type: 'voice.test',
      voice: {
        // Cada prueba suena: no se confunde con otra ni con un llamado.
        id: voiceIdOf({ ...EXAMPLE_SLOT, seat: `test:${randomUUID()}` }),
        text: callText({ ...voice, enabled: true }, EXAMPLE_SLOT),
        volume: voice.volume,
        bell: voice.bell,
        gender: voice.gender,
        ...(voice.speaker ? { speaker: voice.speaker } : {}),
        speed: voice.speed,
      },
    });
    await this.record(user, ip, true, { accion: 'probar-voz' });
    return { ok: true };
  }

  /**
   * "Escuchar" (SPEC-23, regla 14): el audio del ejemplo con la voz que está
   * en pantalla, sin guardar; con `officeId`, dicho en ese consultorio. Sin
   * pacientes, sin registro y sin adelantar a un llamado.
   */
  async listenVoice(
    user: AuthenticatedUser,
    dto: VoiceSettingsDto,
    officeId?: string,
  ): Promise<VoiceAudio> {
    const businessId = requireBusiness(user);
    const voice = await this.validVoice(businessId, dto);
    const { engine } = this.serverVoice;
    if (!engine.available())
      throw new ServiceUnavailableException(NO_SERVER_VOICE);
    let slot = EXAMPLE_SLOT;
    if (officeId) {
      const office = await this.settingsRepository.manager.findOne(Office, {
        where: { id: officeId, businessId },
        relations: { service: true },
      });
      if (!office)
        throw new BadRequestException(
          'Ese consultorio no existe. Recarga la página.',
        );
      const shown = officeOnScreen(office);
      slot = {
        ...EXAMPLE_SLOT,
        officeId: office.id,
        officeName: shown.name,
        officeNumber: shown.number,
        namedOnScreen: !!office.screenName,
        hasFunctions: (
          await functionsByDesk(this.settingsRepository.manager, businessId)
        ).has(office.id),
        serviceId: office.serviceId ?? '',
        serviceName: office.service?.name ?? EXAMPLE_SLOT.serviceName,
      };
    }
    try {
      return await engine.probe(callText({ ...voice, enabled: true }, slot), {
        speed: voice.speed,
        gender: voice.gender,
        speaker: voice.speaker,
      });
    } catch (error) {
      if (error instanceof VoiceUnavailable)
        throw new ServiceUnavailableException(NO_SERVER_VOICE);
      throw error;
    }
  }

  private async validVoice(
    businessId: string,
    dto: VoiceSettingsDto,
  ): Promise<VoiceSettings> {
    const voice = cleanVoice({
      enabled: dto.enabled,
      pieces: dto.pieces,
      nameFormat: dto.nameFormat,
      speed: dto.speed,
      volume: dto.volume,
      bell: dto.bell,
      gender: dto.gender,
      speaker: dto.speaker ?? null,
      officePhrase: dto.officePhrase,
      officePhraseByService: dto.officePhraseByService,
      officeSaidAs: dto.officeSaidAs,
    });
    const m = this.settingsRepository.manager;
    const [services, offices] = await Promise.all([
      m.find(Service, { where: { businessId }, select: { id: true } }),
      m.find(Office, { where: { businessId }, select: { id: true } }),
    ]);
    // Las crudas: una frase de solo espacios no pasa el tope por sanearla.
    const problem = voiceProblem(
      {
        ...voice,
        officePhrase: dto.officePhrase,
        officePhraseByService: dto.officePhraseByService,
        officeSaidAs: dto.officeSaidAs,
      },
      new Set(services.map((s) => s.id)),
      new Set(offices.map((o) => o.id)),
    );
    if (problem) throw new BadRequestException(problem);
    return voice;
  }

  private async voiceCatalog(businessId: string) {
    const m = this.settingsRepository.manager;
    const [services, offices, functions] = await Promise.all([
      m.find(Service, {
        where: { businessId, isActive: true },
        select: { id: true, name: true },
        order: { name: 'ASC' },
      }),
      m.find(Office, {
        where: { businessId, isActive: true },
        order: { name: 'ASC' },
      }),
      functionsByDesk(m, businessId),
    ]);
    return {
      services: services.map((s) => ({ id: s.id, name: s.name })),
      offices: offices.map((o) => ({
        id: o.id,
        ...officeOnScreen(o),
        serviceId: o.serviceId,
        namedOnScreen: !!o.screenName,
        hasFunctions: functions.has(o.id),
      })),
    };
  }

  private async publicVoice(
    businessId: string,
    voice: VoiceSettings,
    version: number,
  ) {
    const { services, offices } = await this.voiceCatalog(businessId);
    return {
      ...voice,
      version,
      pieceOptions: VOICE_PIECES,
      previews: voicePreviews(voice, services, offices),
      serverVoice: this.serverVoice.status(),
    };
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

/** Los ajustes de la cartelera, ya validados al leerlos. */
export function boardSettingsOf(settings: BusinessSettings) {
  return {
    columns: storedColumns(settings.boardColumns),
    abbreviations: storedAbbreviations(settings.abbreviations),
    background: settings.background ?? '',
    backgroundKind: backgroundKindOf(settings.background ?? ''),
  };
}

function toPublicBoardSettings(settings: BusinessSettings) {
  return {
    ...boardSettingsOf(settings),
    version: settings.version,
    fields: Object.values(FIELDS),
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
