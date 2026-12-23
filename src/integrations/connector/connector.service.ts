import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { Appointment } from '../../appointments/entities/appointment.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import {
  addDays,
  todayIn,
  wallClockOf,
} from '../../appointments/helpers/local-time';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from '../../appointments/interfaces/appointment-status';
import {
  requireBusiness,
  signatureOf,
} from '../../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Business } from '../../businesses/entities/business.entity';
import { RealtimeService } from '../../realtime/realtime.service';
import { EVENTS } from '../../security/interfaces/security-events';
import { SecretsService } from '../../security/secrets.service';
import { SecurityEventsService } from '../../security/security-events.service';
import { CommandsService } from '../core/commands.service';
import type { IntegrationContext } from '../core/integration-auth.service';
import { Integration } from '../entities/integration.entity';
import {
  ConnectorRunStatus,
  IntegrationConnector,
} from './entities/integration-connector.entity';
import type {
  AdapterRun,
  AgendaAdapter,
  DayRead,
} from './adapters/agenda-adapter';
import { GenericAdapter } from './adapters/generic.adapter';
import { SaludPlusAdapter } from './adapters/saludplus/saludplus.adapter';
import {
  cleanConfig,
  ConfigProblem,
  type ConnectorConfig,
  type ConnectorSecrets,
  isDue,
  missingSecret,
} from './helpers/connector-config';
import { ConnectorFailure } from './helpers/connector-http';
import {
  looksBroken,
  maskedPreview,
  unknownPlaceholders,
} from './helpers/connector-mapping';

const NOT_FOUND = 'Este negocio todavía no tiene conector.';
const INTEGRATION_NOT_FOUND =
  'La conexión elegida no existe. Crea una en Integraciones.';
const NEEDS_SCOPE =
  'La conexión elegida necesita el permiso "appointments:write" para cargar citas.';
const ALREADY_RUNNING =
  'El conector ya está sincronizando. Espera a que termine.';
/** Tres fallos seguidos avisan en vivo al administrador (regla 2). */
export const FAILURES_TO_WARN = 3;
const MAX_ERRORS_SHOWN = 20;
const PREVIEW_SIZE = 5;
const NOT_SALUDPLUS = 'Enlazar médicos solo aplica al conector de Salud Plus.';
const PROFESSIONAL_NOT_FOUND = 'Ese médico no existe en este negocio.';
const LOCAL_ONLY_DEV =
  'El ambiente "local" de Salud Plus solo existe en desarrollo.';

/**
 * EL CONECTOR (SPEC-34): entra al sistema del negocio con sus credenciales,
 * trae la agenda y la pasa por `appointment.replaceDay` del núcleo de
 * SPEC-32, como si el otro sistema la hubiera empujado.
 */
@Injectable()
export class ConnectorService {
  private readonly logger = new Logger(ConnectorService.name);
  private readonly running = new Set<string>();
  /** SPEC-40: el motor es uno; cada adaptador sabe hablar con un sistema. */
  private readonly adapters: Record<string, AgendaAdapter>;

  constructor(
    @InjectRepository(IntegrationConnector)
    private readonly repo: Repository<IntegrationConnector>,
    private readonly commands: CommandsService,
    private readonly secrets: SecretsService,
    private readonly securityEvents: SecurityEventsService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
  ) {
    const dev = () => this.dev;
    this.adapters = {
      generic: new GenericAdapter(dev),
      saludplus: new SaludPlusAdapter(
        repo.manager,
        dev,
        () => this.config.get<string>('SALUDPLUS_DEV_URL') || null,
      ),
    };
  }

  private adapterOf(connector: Pick<IntegrationConnector, 'adapter'>) {
    return this.adapters[connector.adapter ?? 'generic'];
  }

  private forget(id: string) {
    for (const adapter of Object.values(this.adapters)) adapter.forget(id);
  }

  private get dev() {
    return this.config.get<string>('STAGE') === 'dev';
  }

  // --- El panel ---

  async get(user: AuthenticatedUser) {
    const connector = await this.repo.findOne({
      where: { businessId: requireBusiness(user) },
      relations: { integration: true },
    });
    return {
      connector: connector
        ? this.toPublic(connector, await this.secretsOf(connector.id))
        : null,
    };
  }

  /** Crea o reemplaza el conector. Los secretos que no se manden, se conservan. */
  async save(user: AuthenticatedUser, body: unknown, ip: string | null) {
    const businessId = requireBusiness(user);
    const { config, secrets: incoming } = this.clean(body);
    await this.integrationOf(businessId, config.integrationId);
    const existing = await this.repo.findOneBy({ businessId });
    // Los secretos guardados solo se conservan si sigue el mismo adaptador.
    const secrets = {
      ...(existing && (existing.adapter ?? 'generic') === config.adapter
        ? await this.secretsOf(existing.id)
        : {}),
      ...(incoming ?? {}),
    };
    const missing = missingSecret(config, secrets);
    if (missing)
      throw new BadRequestException({
        statusCode: 400,
        field: missing,
        message: `Falta "${missing}" para ese tipo de credencial.`,
      });
    const values = {
      businessId,
      integrationId: config.integrationId,
      isActive: config.isActive,
      adapter: config.adapter,
      saludplus: config.saludplus,
      auth: config.auth,
      request: config.request,
      mapping: config.mapping,
      schedule: config.schedule,
      secretsEncrypted: this.secrets.encrypt(JSON.stringify(secrets)),
    };
    if (existing) {
      await this.repo.update({ id: existing.id }, values);
      this.forget(existing.id);
    } else
      await this.repo.save(this.repo.create({ ...values, createdBy: user.id }));
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONECTOR_GUARDADO,
      success: true,
      identifier: user.username,
      detail: {
        activo: config.isActive,
        adaptador: config.adapter,
        credencial: config.auth?.type ?? null,
      },
    });
    return this.get(user);
  }

  async remove(user: AuthenticatedUser, ip: string | null) {
    const businessId = requireBusiness(user);
    const existing = await this.repo.findOneBy({ businessId });
    if (!existing) throw new NotFoundException(NOT_FOUND);
    await this.repo.delete({ id: existing.id });
    this.forget(existing.id);
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONECTOR_BORRADO,
      success: true,
      identifier: user.username,
    });
  }

  /**
   * "Probar": una petición real y las primeras 5 citas como las entendió
   * DigiTurno (paciente tapado), sin guardar nada. Con cuerpo, prueba esa
   * configuración sin guardarla; sin cuerpo, la guardada.
   */
  async test(user: AuthenticatedUser, body: unknown) {
    const businessId = requireBusiness(user);
    const business = await this.businessOf(businessId);
    const saved = await this.repo.findOneBy({ businessId });
    let run: AdapterRun;
    if (body && typeof body === 'object' && Object.keys(body).length) {
      const { config, secrets: incoming } = this.clean(body);
      await this.integrationOf(businessId, config.integrationId);
      const secrets = {
        ...(saved && (saved.adapter ?? 'generic') === config.adapter
          ? await this.secretsOf(saved.id)
          : {}),
        ...(incoming ?? {}),
      };
      const missing = missingSecret(config, secrets);
      if (missing)
        throw new BadRequestException({
          statusCode: 400,
          field: missing,
          message: `Falta "${missing}" para ese tipo de credencial.`,
        });
      run = {
        connector: this.repo.create({
          ...config,
          id: `prueba:${businessId}`,
          businessId,
          professionalLinks: saved?.professionalLinks ?? {},
        }),
        secrets,
        preview: true,
      };
    } else {
      if (!saved) throw new NotFoundException(NOT_FOUND);
      run = {
        connector: saved,
        secrets: await this.secretsOf(saved.id),
        preview: true,
      };
    }
    const date = todayIn(business.timeZone);
    try {
      const read = await this.adapterOf(run.connector).readDay(
        run,
        date,
        business.timeZone,
      );
      return {
        ok: true,
        date,
        received: read.received,
        valid: read.items.length,
        ignored: read.ignored,
        otherDay: read.otherDay,
        errors: read.errors.slice(0, MAX_ERRORS_SHOWN),
        preview: read.items.slice(0, PREVIEW_SIZE).map(maskedPreview),
        // SPEC-40: solo los adaptadores que los conocen (Salud Plus).
        ...(read.unlinked ? { unlinked: read.unlinked } : {}),
        ...(read.pendingPatient !== undefined
          ? { pendingPatient: read.pendingPatient }
          : {}),
      };
    } catch (error) {
      return { ok: false, date, error: this.messageOf(error) };
    }
  }

  /** "Sincronizar ahora" (aunque esté apagado o fuera de horario). */
  async syncNow(user: AuthenticatedUser) {
    const connector = await this.repo.findOneBy({
      businessId: requireBusiness(user),
    });
    if (!connector) throw new NotFoundException(NOT_FOUND);
    if (this.running.has(connector.id))
      throw new ConflictException(ALREADY_RUNNING);
    await this.sync(connector);
    const fresh = await this.repo.findOneOrFail({
      where: { id: connector.id },
      relations: { integration: true },
    });
    return {
      connector: this.toPublic(fresh, await this.secretsOf(fresh.id)),
    };
  }

  /**
   * SPEC-40 (D2, v2): enlaza a mano un médico de Salud Plus (su idUsuario)
   * con uno de DigiTurno; `professionalId: null` lo desenlaza.
   */
  async linkProfessional(
    user: AuthenticatedUser,
    body: { externalUserId: string; professionalId: string | null },
    ip: string | null,
  ) {
    const businessId = requireBusiness(user);
    const connector = await this.repo.findOneBy({ businessId });
    if (!connector) throw new NotFoundException(NOT_FOUND);
    if (connector.adapter !== 'saludplus')
      throw new BadRequestException(NOT_SALUDPLUS);
    const links = { ...(connector.professionalLinks ?? {}) };
    if (body.professionalId) {
      const professional = await this.repo.manager.findOneBy(Professional, {
        businessId,
        id: body.professionalId,
      });
      if (!professional) throw new NotFoundException(PROFESSIONAL_NOT_FOUND);
      links[body.externalUserId] = professional.id;
    } else delete links[body.externalUserId];
    await this.repo.update({ id: connector.id }, { professionalLinks: links });
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type: EVENTS.CONECTOR_GUARDADO,
      success: true,
      identifier: user.username,
      detail: {
        enlace: body.externalUserId,
        medico: body.professionalId,
      },
    });
    return this.get(user);
  }

  // --- El ciclo ---

  /** Cada minuto: los conectores encendidos a los que les toca. */
  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    let connectors: IntegrationConnector[];
    try {
      connectors = await this.repo.find({ where: { isActive: true } });
    } catch (error) {
      this.logger.error('No se pudieron leer los conectores', error);
      return;
    }
    const now = Date.now();
    for (const connector of connectors) {
      if (this.running.has(connector.id)) continue;
      try {
        const business = await this.businessOf(connector.businessId);
        const local = wallClockOf(new Date(now), business.timeZone).time;
        if (!isDue(connector.schedule, local, connector.lastRunAt, now))
          continue;
        await this.sync(connector);
      } catch (error) {
        this.logger.error(`Conector ${connector.id}: ${this.messageOf(error)}`);
      }
    }
  }

  /** Una sincronización completa. Nunca lanza: deja el resultado guardado. */
  private async sync(connector: IntegrationConnector) {
    if (this.running.has(connector.id)) return;
    this.running.add(connector.id);
    const startedAt = new Date();
    let status: ConnectorRunStatus = 'ok';
    let error: string | null = null;
    const days: object[] = [];
    try {
      const ctx = await this.contextOf(connector);
      const secrets = await this.secretsOf(connector.id);
      const run: AdapterRun = { connector, secrets, preview: false };
      const adapter = this.adapterOf(connector);
      const today = todayIn(ctx.business.timeZone);
      const dates =
        connector.schedule.days === 'todayAndTomorrow'
          ? [today, addDays(today, 1)]
          : [today];
      // Primero se lee todo: si un día falla, no se toca ninguno (regla 2).
      const reads: DayRead[] = [];
      for (const date of dates)
        reads.push(await adapter.readDay(run, date, ctx.business.timeZone));
      // Regla 3: una respuesta que borraría más de la mitad se detiene.
      for (const read of reads) {
        const { existing, disappearing } = await this.wouldCancel(ctx, read);
        if (looksBroken(existing, disappearing))
          throw new StoppedRun(
            `La respuesta del ${read.date} haría cancelar ${disappearing} de ${existing} citas: parece rota. No se cambió nada.`,
          );
      }
      for (const read of reads) {
        const result = await this.commands.replaceDayItems(
          ctx,
          read.date,
          read.items,
          read.keep,
        );
        days.push({
          date: read.date,
          received: read.received,
          created: result.created,
          updated: result.updated,
          unchanged: result.unchanged,
          failed: result.failed,
          cancelled: result.cancelled,
          ignored: read.ignored,
          otherDay: read.otherDay,
          mappingErrors: read.errors.length,
          ...(read.unlinked ? { unlinked: read.unlinked } : {}),
          ...(read.pendingPatient !== undefined
            ? { pendingPatient: read.pendingPatient }
            : {}),
          errors: [
            ...read.errors.map((e) => ({
              externalId: e.externalId,
              field: e.field,
              message: e.message,
            })),
            ...result.results
              .filter((r) => !r.ok)
              .map((r) => ({
                externalId: r.externalId as string | null,
                field: (r.error as { field?: string })?.field ?? null,
                message: (r.error as { message?: string })?.message ?? '',
              })),
          ].slice(0, MAX_ERRORS_SHOWN),
        });
      }
    } catch (failure) {
      status = failure instanceof StoppedRun ? 'stopped' : 'failed';
      error = this.messageOf(failure);
    } finally {
      this.running.delete(connector.id);
    }

    const failures = status === 'ok' ? 0 : connector.consecutiveFailures + 1;
    await this.repo.update(
      { id: connector.id },
      {
        lastRunAt: startedAt,
        lastStatus: status,
        lastError: error,
        lastSummary: status === 'ok' ? { days } : null,
        consecutiveFailures: failures,
        ...(status === 'ok' ? { lastSuccessAt: startedAt } : {}),
      },
    );
    if (status !== 'ok')
      this.logger.warn(
        `Conector del negocio ${connector.businessId}: ${error} (${failures} seguidos)`,
      );
    // Aviso en vivo: al terminar bien tras fallos, al detenerse y al 3.er fallo.
    if (
      status === 'stopped' ||
      failures === FAILURES_TO_WARN ||
      (status === 'ok' && connector.consecutiveFailures > 0)
    ) {
      this.realtime.publish(connector.businessId, {
        type: 'connector.changed',
        status,
        failures,
        message: error,
      });
      if (status !== 'ok')
        await this.securityEvents.record({
          businessId: connector.businessId,
          type: EVENTS.CONECTOR_FALLIDO,
          success: false,
          detail: { estado: status, seguidos: failures, motivo: error },
        });
    }
  }

  // --- Por dentro ---

  /** Las citas de ese día que trajo ESTA conexión y desaparecerían. */
  private async wouldCancel(ctx: IntegrationContext, read: DayRead) {
    const stale = await this.repo.manager.find(Appointment, {
      where: {
        businessId: ctx.business.id,
        date: read.date,
        origin: AppointmentOrigin.INTEGRATION,
        createdBy: ctx.integration.id,
        status: AppointmentStatus.SCHEDULED,
        externalId: Not(IsNull()),
      },
      select: { id: true, externalId: true },
    });
    const present = new Set([
      ...read.items
        .filter((i) => i.status !== 'CANCELLED')
        .map((i) => i.externalId),
      ...read.keep,
    ]);
    return {
      existing: stale.length,
      disappearing: stale.filter((a) => !present.has(a.externalId as string))
        .length,
    };
  }

  private clean(body: unknown) {
    try {
      const result = cleanConfig(body);
      const { request, auth } = result.config;
      if (result.config.saludplus?.environment === 'local' && !this.dev)
        throw new ConfigProblem('saludplus.environment', LOCAL_ONLY_DEV);
      if (!request || !auth) return result;
      const known = [
        'date',
        'dateFormatted',
        'page',
        'cursor',
        ...Object.keys(request.variables),
      ];
      const unknown = [
        ...unknownPlaceholders(request.url, known),
        ...unknownPlaceholders(request.body ?? '', known),
        ...Object.values(request.headers).flatMap((h) =>
          unknownPlaceholders(h, known),
        ),
        ...(auth.loginBody
          ? unknownPlaceholders(auth.loginBody, ['username', 'password'])
          : []),
      ];
      if (unknown.length)
        throw new ConfigProblem(
          'request.url',
          `No sé qué poner en {{${unknown[0]}}}: usa date, dateFormatted, page, cursor o una variable tuya (en el login, username y password).`,
        );
      return result;
    } catch (error) {
      if (error instanceof ConfigProblem)
        throw new BadRequestException({
          statusCode: 400,
          field: error.field,
          message: error.message,
        });
      throw error;
    }
  }

  private async integrationOf(businessId: string, id: string) {
    const integration = await this.repo.manager.findOneBy(Integration, {
      id,
      businessId,
    });
    if (!integration) throw new BadRequestException(INTEGRATION_NOT_FOUND);
    if (!integration.scopes.includes('appointments:write'))
      throw new BadRequestException(NEEDS_SCOPE);
    return integration;
  }

  private async contextOf(
    connector: IntegrationConnector,
  ): Promise<IntegrationContext> {
    const integration = await this.repo.manager.findOneBy(Integration, {
      id: connector.integrationId,
    });
    if (!integration) throw new ConnectorFailure(INTEGRATION_NOT_FOUND);
    if (!integration.isActive)
      throw new ConnectorFailure(
        `La conexión "${integration.name}" está apagada en Integraciones.`,
      );
    if (!integration.scopes.includes('appointments:write'))
      throw new ConnectorFailure(NEEDS_SCOPE);
    return {
      integration,
      business: await this.businessOf(connector.businessId),
    };
  }

  private async businessOf(id: string) {
    const business = await this.repo.manager.findOne(Business, {
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        timeZone: true,
        isActive: true,
      },
    });
    if (!business?.isActive)
      throw new ConnectorFailure('El negocio no está activo.');
    return business;
  }

  private async secretsOf(id: string): Promise<ConnectorSecrets> {
    const row = await this.repo
      .createQueryBuilder('c')
      .addSelect('c.secretsEncrypted')
      .where('c.id = :id', { id })
      .getOne();
    const raw = row ? this.secrets.decrypt(row.secretsEncrypted) : null;
    try {
      return raw ? (JSON.parse(raw) as ConnectorSecrets) : {};
    } catch {
      return {};
    }
  }

  private messageOf(error: unknown): string {
    if (error instanceof ConnectorFailure || error instanceof StoppedRun)
      return error.message;
    if (error instanceof Error) {
      this.logger.error(error.stack ?? error.message);
      return 'El sistema tuvo una falla al sincronizar. Revisa el registro del servidor.';
    }
    return String(error);
  }

  private toPublic(c: IntegrationConnector, secrets: ConnectorSecrets) {
    const config: ConnectorConfig = {
      adapter: c.adapter ?? 'generic',
      integrationId: c.integrationId,
      isActive: c.isActive,
      auth: c.auth,
      request: c.request,
      mapping: c.mapping,
      saludplus: c.saludplus,
      schedule: c.schedule,
    };
    return {
      id: c.id,
      ...config,
      integrationName: c.integration?.name ?? null,
      /** SPEC-40 (D2): idUsuario de Salud Plus → médico de DigiTurno. */
      professionalLinks: c.professionalLinks ?? {},
      /** Qué secretos hay guardados (nunca su valor). */
      secretsSet: {
        password: !!secrets.password,
        token: !!secrets.token,
        headerValue: !!secrets.headerValue,
        clientSecret: !!secrets.clientSecret,
      },
      state: {
        running: this.running.has(c.id),
        lastRunAt: c.lastRunAt?.toISOString() ?? null,
        lastSuccessAt: c.lastSuccessAt?.toISOString() ?? null,
        lastStatus: c.lastStatus,
        lastError: c.lastError,
        lastSummary: c.lastSummary,
        consecutiveFailures: c.consecutiveFailures,
      },
      updatedAt: c.updatedAt?.toISOString() ?? null,
    };
  }
}

/** Regla 3: se detuvo a propósito, no es una falla de red. */
class StoppedRun extends Error {}
