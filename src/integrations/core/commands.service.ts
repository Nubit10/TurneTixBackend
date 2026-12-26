import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { DataSource, EntityManager, In, IsNull, Not } from 'typeorm';
import {
  Appointment,
  APPOINTMENT_EXTERNAL_ID,
  APPOINTMENT_OF_DAY,
} from '../../appointments/entities/appointment.entity';
import { AppointmentsService } from '../../appointments/appointments.service';
import {
  daysBetween,
  instantOf,
  isValidDate,
  todayIn,
} from '../../appointments/helpers/local-time';
import { normalizeDocument } from '../../appointments/helpers/patient-document';
import {
  AppointmentOrigin,
  AppointmentStatus,
} from '../../appointments/interfaces/appointment-status';
import { Business } from '../../businesses/entities/business.entity';
import { isUniqueViolation } from '../../common/helpers/is-unique-violation';
import { CounterService } from '../../counter/counter.service';
import { CatalogOfficeDto } from '../../offices/dto/create-office.dto';
import { UpdateOfficeDto } from '../../offices/dto/update-office.dto';
import { OfficeAlias } from '../../offices/entities/office-alias.entity';
import { Office } from '../../offices/entities/office.entity';
import { OfficesService } from '../../offices/offices.service';
import { onlyRoomId } from '../../rooms/helpers/only-room';
import { CreateProfessionalDto } from '../../professionals/dto/create-professional.dto';
import { UpdateProfessionalDto } from '../../professionals/dto/update-professional.dto';
import { Professional } from '../../professionals/entities/professional.entity';
import { Shift } from '../../professionals/interfaces/shift';
import { ProfessionalsService } from '../../professionals/professionals.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { CreateServiceDto } from '../../services/dto/create-service.dto';
import { UpdateServiceDto } from '../../services/dto/update-service.dto';
import { Service } from '../../services/entities/service.entity';
import { ServicesService } from '../../services/services.service';
import { Ticket } from '../../tickets/entities/ticket.entity';
import {
  AppointmentBatchDto,
  AppointmentUpsertDto,
  CancelDto,
  EventsQueryDto,
  ExternalIdDto,
  ListAppointmentsQueryDto,
  OfficeUpsertDto,
  ProfessionalUpsertDto,
  ReplaceDayDto,
  ServiceUpsertDto,
  TicketsQueryDto,
  WalkInDto,
} from '../dto/command.dto';
import {
  ErrorBody,
  fail,
  IntegrationError,
} from '../helpers/integration-error';
import { Scope } from '../helpers/scopes';
import {
  appointmentShape,
  closedByOf,
  Ref,
  refOf,
  ticketShape,
} from '../helpers/shapes';
import { IntegrationEventsService } from '../events/integration-events.service';
import { fingerprintOf, IdempotencyService } from './idempotency.service';
import {
  IntegrationAuthService,
  IntegrationContext,
} from './integration-auth.service';

/** El sobre de un comando: igual por API, webhook y WebSocket. */
export interface Envelope {
  id?: string | null;
  type: string;
  data?: unknown;
}

/** La respuesta a un comando: igual por los tres transportes. */
export interface Reply {
  id: string | null;
  ok: boolean;
  status: number;
  data?: unknown;
  error?: ErrorBody & Record<string, unknown>;
}

interface Outcome {
  status: number;
  data: unknown;
}

interface Command {
  scope: Scope | null;
  /** Escrituras: se guardan para la idempotencia. */
  write: boolean;
  run: (ctx: IntegrationContext, data: unknown) => Promise<Outcome>;
}

/** SPEC-49: si el nombre cambia, los nombres sueltos de antes ya no valen. */
const firstNameAfter = (
  stored: Pick<Appointment, 'patientName'>,
  patientName: string,
): Partial<Pick<Appointment, 'patientFirstName'>> =>
  stored.patientName === patientName ? {} : { patientFirstName: null };

const CANCEL_MISSING = 'No vino en la agenda del sistema del negocio.';
const MAX_RANGE_DAYS = 31;

/**
 * EL ADAPTADOR (SPEC-32): un comando, venga por API, webhook o WebSocket,
 * pasa por aquí. Valida, mira el permiso y la idempotencia, y llama a los
 * services de siempre; la respuesta tiene siempre la misma forma.
 */
@Injectable()
export class CommandsService {
  private readonly logger = new Logger(CommandsService.name);
  readonly commands: Record<string, Command>;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auth: IntegrationAuthService,
    private readonly idempotency: IdempotencyService,
    private readonly appointments: AppointmentsService,
    private readonly services: ServicesService,
    private readonly professionals: ProfessionalsService,
    private readonly offices: OfficesService,
    private readonly counter: CounterService,
    private readonly realtime: RealtimeService,
    private readonly events: IntegrationEventsService,
  ) {
    const cmd = (
      scope: Scope | null,
      write: boolean,
      run: Command['run'],
    ): Command => ({ scope, write, run });
    this.commands = {
      ping: cmd(null, false, (ctx) => this.ping(ctx)),
      'catalog.get': cmd('catalog:read', false, (ctx) => this.catalog(ctx)),
      'catalog.service.upsert': cmd('catalog:write', true, (ctx, d) =>
        this.upsertService(ctx, d),
      ),
      'catalog.professional.upsert': cmd('catalog:write', true, (ctx, d) =>
        this.upsertProfessional(ctx, d),
      ),
      'catalog.office.upsert': cmd('catalog:write', true, (ctx, d) =>
        this.upsertOffice(ctx, d),
      ),
      'appointment.upsert': cmd('appointments:write', true, (ctx, d) =>
        this.upsertAppointment(ctx, d),
      ),
      'appointment.batch': cmd('appointments:write', true, (ctx, d) =>
        this.batch(ctx, d),
      ),
      'appointment.replaceDay': cmd('appointments:write', true, (ctx, d) =>
        this.replaceDay(ctx, d),
      ),
      'appointment.cancel': cmd('appointments:write', true, (ctx, d) =>
        this.cancel(ctx, d),
      ),
      'appointment.get': cmd('appointments:read', false, (ctx, d) =>
        this.getAppointment(ctx, d),
      ),
      'appointment.list': cmd('appointments:read', false, (ctx, d) =>
        this.listAppointments(ctx, d),
      ),
      'appointment.arrival': cmd('arrivals:write', true, (ctx, d) =>
        this.arrival(ctx, d),
      ),
      'walkIn.create': cmd('walk-in:write', true, (ctx, d) =>
        this.walkIn(ctx, d),
      ),
      'ticket.list': cmd('tickets:read', false, (ctx, d) =>
        this.listTickets(ctx, d),
      ),
      'event.list': cmd('events:read', false, (ctx, d) =>
        this.listEvents(ctx, d),
      ),
    };
  }

  private get manager(): EntityManager {
    return this.dataSource.manager;
  }

  /** Ejecuta un sobre y responde siempre `{ id, ok, status, data | error }`. */
  async execute(ctx: IntegrationContext, envelope: Envelope): Promise<Reply> {
    const id =
      typeof envelope?.id === 'string' && envelope.id.trim()
        ? envelope.id.trim().slice(0, 120)
        : null;
    try {
      const type = typeof envelope?.type === 'string' ? envelope.type : '';
      const command = this.commands[type];
      if (!command)
        throw fail(
          'unknown_command',
          `"${type || '(vacío)'}" no es un comando de DigiTurno.`,
          'type',
        );
      if (command.scope) this.auth.requireScope(ctx, command.scope);
      const data = envelope.data ?? {};
      const fingerprint =
        command.write && id ? fingerprintOf(type, data) : null;
      if (fingerprint && id) {
        const previous = await this.idempotency.find(ctx.integration.id, id);
        if (previous) {
          if (previous.fingerprint !== fingerprint)
            throw fail(
              'idempotency_conflict',
              'Ese id ya se usó con otro contenido. Usa un id nuevo por cada comando distinto.',
              'id',
            );
          return { ...(previous.response as Reply), id };
        }
      }
      const reply = await this.run(command, ctx, data, id);
      if (fingerprint && id && reply.status < 500)
        await this.idempotency.save(
          ctx.integration.id,
          id,
          fingerprint,
          reply.status,
          reply,
        );
      return reply;
    } catch (error) {
      return this.failure(id, error);
    }
  }

  private async run(
    command: Command,
    ctx: IntegrationContext,
    data: unknown,
    id: string | null,
  ): Promise<Reply> {
    try {
      const outcome = await command.run(ctx, data);
      return { id, ok: true, status: outcome.status, data: outcome.data };
    } catch (error) {
      return this.failure(id, error);
    }
  }

  failure(id: string | null, error: unknown): Reply {
    const body = this.errorBody(error);
    return { id, ok: false, status: body.statusCode, error: body };
  }

  errorBody(error: unknown): ErrorBody & Record<string, unknown> {
    if (error instanceof IntegrationError)
      return error.getResponse() as ErrorBody & Record<string, unknown>;
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const response = error.getResponse() as { message?: unknown } | string;
      const raw = typeof response === 'string' ? response : response.message;
      const message = Array.isArray(raw)
        ? raw.join(' ')
        : typeof raw === 'string'
          ? raw
          : error.message;
      const code =
        status === 404
          ? 'not_found'
          : status === 409
            ? 'conflict'
            : status === 403
              ? 'forbidden'
              : status === 429
                ? 'rate_limited'
                : status === 503
                  ? 'unavailable'
                  : status >= 500
                    ? 'internal_error'
                    : 'business_rule';
      return { statusCode: status, code, message };
    }
    this.logger.error(error instanceof Error ? error.stack : String(error));
    return {
      statusCode: 500,
      code: 'internal_error',
      message: 'DigiTurno tuvo una falla. Reintenta con el mismo id.',
    };
  }

  // --- Validación ---

  /** class-validator con el primer error como `validation_failed` y su campo. */
  async parse<T extends object>(
    cls: new () => T,
    data: unknown,
    prefix = '',
  ): Promise<T> {
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw fail(
        'validation_failed',
        'El cuerpo tiene que ser un objeto JSON.',
        prefix || undefined,
      );
    const instance = plainToInstance(cls, data);
    const errors = await validate(instance, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    if (errors.length) {
      const [field, message] = firstError(errors);
      throw fail('validation_failed', message, prefix + field);
    }
    return instance;
  }

  // --- Comandos ---

  private ping(ctx: IntegrationContext): Promise<Outcome> {
    const { integration, business } = ctx;
    return Promise.resolve({
      status: 200,
      data: {
        integration: {
          id: integration.id,
          name: integration.name,
          scopes: integration.scopes,
          events: integration.events,
        },
        business: {
          code: business.code,
          name: business.name,
          timeZone: business.timeZone,
          today: todayIn(business.timeZone),
        },
        apiVersion: 'v1',
      },
    });
  }

  private async catalog(ctx: IntegrationContext): Promise<Outcome> {
    const businessId = ctx.business.id;
    const [services, professionals, offices] = await Promise.all([
      this.manager.find(Service, {
        where: { businessId },
        order: { name: 'ASC' },
      }),
      this.manager.find(Professional, {
        where: { businessId },
        order: { name: 'ASC' },
      }),
      this.manager.find(Office, {
        where: { businessId },
        order: { name: 'ASC' },
      }),
    ]);
    const serviceRef = new Map(services.map((s) => [s.id, refOf(s)]));
    return {
      status: 200,
      data: {
        services: services.map((s) => ({
          ...refOf(s),
          queueMode: s.queueMode,
          isActive: s.isActive,
        })),
        professionals: professionals.map((p) => ({
          ...refOf(p),
          service: serviceRef.get(p.serviceId) ?? null,
          shift: p.shift,
          isActive: p.isActive,
        })),
        offices: offices.map((o) => ({
          ...refOf(o),
          service: o.serviceId ? (serviceRef.get(o.serviceId) ?? null) : null,
          isActive: o.isActive,
        })),
      },
    };
  }

  private async upsertService(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(ServiceUpsertDto, raw);
    const actor = this.auth.actorOf(ctx);
    const existing = await this.manager.findOneBy(Service, {
      businessId: ctx.business.id,
      externalKey: input.key,
    });
    const fields = {
      name: input.name,
      queueMode: input.queueMode,
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    };
    if (existing) {
      await this.services.update(
        actor,
        existing.id,
        await this.parse(UpdateServiceDto, fields),
        null,
      );
      return {
        status: 200,
        data: { service: await this.serviceOut(existing.id), created: false },
      };
    }
    const created = (await this.services.create(
      actor,
      await this.parse(CreateServiceDto, fields),
      null,
    )) as { id: string };
    await this.manager.update(
      Service,
      { id: created.id },
      { externalKey: input.key },
    );
    return {
      status: 201,
      data: { service: await this.serviceOut(created.id), created: true },
    };
  }

  private async upsertProfessional(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(ProfessionalUpsertDto, raw);
    const actor = this.auth.actorOf(ctx);
    const businessId = ctx.business.id;
    const service = await this.serviceByKey(
      businessId,
      input.serviceKey,
      'serviceKey',
    );
    const officeId = input.officeKey
      ? (await this.officeByKey(businessId, input.officeKey)).id
      : undefined;
    const existing = await this.manager.findOneBy(Professional, {
      businessId,
      externalKey: input.key,
    });
    const fields: Record<string, unknown> = {
      name: input.name,
      serviceId: service.id,
      ...(officeId !== undefined ? { officeId } : {}),
      ...(input.shift ? { shift: input.shift } : {}),
    };
    if (existing) {
      if (input.isActive !== undefined) fields.isActive = input.isActive;
      await this.professionals.update(
        actor,
        existing.id,
        await this.parse(UpdateProfessionalDto, fields),
        null,
      );
      return {
        status: 200,
        data: {
          professional: await this.professionalOut(existing.id),
          created: false,
        },
      };
    }
    const created = (await this.professionals.create(
      actor,
      await this.parse(CreateProfessionalDto, {
        shift: Shift.FULL_DAY,
        ...fields,
      }),
      null,
    )) as { id: string };
    await this.manager.update(
      Professional,
      { id: created.id },
      { externalKey: input.key },
    );
    if (input.isActive === false)
      await this.professionals.update(
        actor,
        created.id,
        await this.parse(UpdateProfessionalDto, { isActive: false }),
        null,
      );
    return {
      status: 201,
      data: {
        professional: await this.professionalOut(created.id),
        created: true,
      },
    };
  }

  private async upsertOffice(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(OfficeUpsertDto, raw);
    const actor = this.auth.actorOf(ctx);
    const businessId = ctx.business.id;
    const serviceId = input.serviceKey
      ? (await this.serviceByKey(businessId, input.serviceKey, 'serviceKey')).id
      : undefined;
    const existing = await this.officeByKey(businessId, input.key).catch(
      () => null,
    );
    const fields: Record<string, unknown> = {
      name: input.name,
      ...(serviceId !== undefined ? { serviceId } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    };
    if (existing) {
      await this.offices.update(
        actor,
        existing.id,
        await this.parse(UpdateOfficeDto, fields),
        null,
      );
      return {
        status: 200,
        data: { office: await this.officeOut(existing.id), created: false },
      };
    }
    const created = await this.offices.create(
      actor,
      {
        ...(await this.parse(CatalogOfficeDto, fields)),
        roomId: await onlyRoomId(this.manager, businessId),
      },
      null,
    );
    await this.manager.update(
      Office,
      { id: created.id },
      { externalKey: input.key },
    );
    return {
      status: 201,
      data: { office: await this.officeOut(created.id), created: true },
    };
  }

  private async upsertAppointment(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(AppointmentUpsertDto, raw);
    return this.upsertOne(ctx, input);
  }

  /** Crear o actualizar UNA cita por su `externalId` (como la carga, SPEC-10). */
  private async upsertOne(
    ctx: IntegrationContext,
    input: AppointmentUpsertDto,
  ): Promise<Outcome> {
    const { business, integration } = ctx;
    const businessId = business.id;
    const tz = business.timeZone;
    if (!isValidDate(input.date))
      throw fail('validation_failed', 'La fecha no existe.', 'date');
    const today = todayIn(tz);
    const existing = await this.manager.findOneBy(Appointment, {
      businessId,
      externalId: input.externalId,
    });

    // Cancelar por upsert.
    if (input.status === 'CANCELLED') {
      if (!existing)
        return {
          status: 200,
          data: { appointment: null, created: false, changed: false },
        };
      if (existing.status === AppointmentStatus.CANCELLED)
        return {
          status: 200,
          data: {
            appointment: await this.appointmentOut(existing.id),
            created: false,
            changed: false,
          },
        };
      await this.appointments.cancel(
        this.auth.actorOf(ctx),
        existing.id,
        { reason: input.cancelReason ?? undefined },
        null,
      );
      return {
        status: 200,
        data: {
          appointment: await this.appointmentOut(existing.id),
          created: false,
          changed: true,
        },
      };
    }

    if (input.professionalKey && input.professionalId)
      throw fail(
        'validation_failed',
        'Manda professionalKey o professionalId, no los dos.',
        'professionalKey',
      );
    if (!input.professionalKey && !input.professionalId)
      throw fail(
        'validation_failed',
        'Falta el profesional: professionalKey (o professionalId).',
        'professionalKey',
      );
    const professional = input.professionalId
      ? await this.manager.findOneBy(Professional, {
          businessId,
          id: input.professionalId,
        })
      : await this.manager.findOneBy(Professional, {
          businessId,
          externalKey: input.professionalKey,
        });
    if (!professional)
      throw fail(
        'professional_not_found',
        `No existe un profesional con la clave "${input.professionalKey ?? input.professionalId}".`,
        input.professionalId ? 'professionalId' : 'professionalKey',
      );
    if (!professional.isActive)
      throw fail(
        'professional_inactive',
        `${professional.name} está inactivo en DigiTurno.`,
        'professionalKey',
      );
    const service = input.serviceKey
      ? await this.serviceByKey(businessId, input.serviceKey, 'serviceKey')
      : { id: professional.serviceId };
    const document = normalizeDocument(input.patient.document);
    if (!document)
      throw fail(
        'validation_failed',
        'El documento del paciente no tiene dígitos ni letras.',
        'patient.document',
      );
    const startsAt = instantOf(input.date, input.time, tz);
    const descriptive = {
      patientName: input.patient.name,
      documentType: input.patient.documentType ?? null,
      procedure: input.procedure ?? null,
      cups: input.cups ?? null,
    };

    if (!existing) {
      if (input.date < today)
        throw fail(
          'business_rule',
          `No se cargan citas de días pasados (${input.date}).`,
          'date',
        );
      const values = {
        businessId,
        externalId: input.externalId,
        patientDocument: document,
        ...descriptive,
        professionalId: professional.id,
        reportProfessionalId: professional.id,
        serviceId: service.id,
        startsAt,
        date: input.date,
        status: AppointmentStatus.SCHEDULED,
        origin: AppointmentOrigin.INTEGRATION,
        createdBy: integration.id,
      };
      try {
        const saved = await this.manager.save(
          Appointment,
          this.manager.create(Appointment, values),
        );
        this.queuesOfToday(businessId, today, [values]);
        return {
          status: 201,
          data: {
            appointment: await this.appointmentOut(saved.id),
            created: true,
            changed: true,
          },
        };
      } catch (error) {
        if (isUniqueViolation(error, APPOINTMENT_EXTERNAL_ID)) {
          // Otra petición la creó a la vez: se trata como actualización.
          return this.upsertOne(ctx, input);
        }
        if (!isUniqueViolation(error, APPOINTMENT_OF_DAY)) throw error;
        // Ya existe esa misma cita (del archivo o del panel): se adopta.
        const same = await this.manager.findOneByOrFail(Appointment, {
          businessId,
          date: input.date,
          patientDocument: document,
          professionalId: professional.id,
          startsAt,
        });
        if (same.externalId && same.externalId !== input.externalId)
          throw fail(
            'duplicate_appointment',
            `El paciente ya tiene otra cita (${same.externalId}) con ese profesional a esa hora.`,
            'externalId',
          );
        await this.manager.update(
          Appointment,
          { id: same.id },
          {
            externalId: input.externalId,
            ...descriptive,
            ...firstNameAfter(same, descriptive.patientName),
            ...(same.status === AppointmentStatus.CANCELLED
              ? {
                  status: AppointmentStatus.SCHEDULED,
                  cancelledAt: null,
                  cancelledBy: null,
                  cancelReason: null,
                }
              : {}),
          },
        );
        this.queuesOfToday(businessId, today, [same]);
        return {
          status: 200,
          data: {
            appointment: await this.appointmentOut(same.id),
            created: false,
            changed: true,
            adopted: true,
          },
        };
      }
    }

    // Ya existe: actualizar.
    const moved =
      existing.startsAt.getTime() !== startsAt.getTime() ||
      existing.professionalId !== professional.id ||
      existing.serviceId !== service.id;
    const describedChanged =
      existing.patientName !== descriptive.patientName ||
      (existing.documentType ?? null) !== descriptive.documentType ||
      (existing.procedure ?? null) !== descriptive.procedure ||
      (existing.cups ?? null) !== descriptive.cups ||
      existing.patientDocument !== document;
    const reactivate = existing.status === AppointmentStatus.CANCELLED;
    if (!moved && !describedChanged && !reactivate)
      return {
        status: 200,
        data: {
          appointment: await this.appointmentOut(existing.id),
          created: false,
          changed: false,
        },
      };
    if (
      (moved || existing.patientDocument !== document) &&
      (existing.status === AppointmentStatus.ARRIVED ||
        existing.status === AppointmentStatus.ATTENDED)
    )
      throw fail(
        'appointment_in_progress',
        'El paciente ya llegó: no se le puede cambiar la hora, el profesional ni el documento.',
        'time',
      );
    if ((moved || reactivate) && input.date < today)
      throw fail(
        'business_rule',
        `No se mueven citas a días pasados (${input.date}).`,
        'date',
      );

    const changes: Partial<Appointment> & Record<string, unknown> = {
      ...descriptive,
      ...firstNameAfter(existing, descriptive.patientName),
      patientDocument: document,
      patientKey: null,
    };
    if (moved) {
      Object.assign(changes, {
        originalStartsAt: existing.originalStartsAt ?? existing.startsAt,
        startsAt,
        date: input.date,
        professionalId: professional.id,
        serviceId: service.id,
        rescheduleCount: existing.rescheduleCount + 1,
        rescheduledAt: new Date(),
        rescheduledBy: integration.id,
        rescheduleReason: `Integración: ${integration.name}`,
      });
    }
    if (reactivate)
      Object.assign(changes, {
        status: AppointmentStatus.SCHEDULED,
        cancelledAt: null,
        cancelledBy: null,
        cancelReason: null,
      });
    try {
      const result = await this.manager.update(
        Appointment,
        { id: existing.id, status: existing.status },
        changes,
      );
      if (!result.affected)
        throw fail(
          'business_rule',
          'La cita cambió en DigiTurno mientras llegaba la actualización. Reintenta.',
          'externalId',
        );
    } catch (error) {
      if (isUniqueViolation(error, APPOINTMENT_OF_DAY))
        throw fail(
          'duplicate_appointment',
          'El paciente ya tiene otra cita con ese profesional a esa hora.',
          'time',
        );
      throw error;
    }
    this.queuesOfToday(businessId, today, [
      existing,
      {
        date: input.date,
        serviceId: service.id,
        professionalId: professional.id,
      },
    ]);
    return {
      status: 200,
      data: {
        appointment: await this.appointmentOut(existing.id),
        created: false,
        changed: true,
      },
    };
  }

  private async batch(ctx: IntegrationContext, raw: unknown): Promise<Outcome> {
    const input = await this.parse(AppointmentBatchDto, raw);
    const { results, summary } = await this.processMany(
      ctx,
      input.appointments,
    );
    return { status: 200, data: { ...summary, results } };
  }

  private async processMany(
    ctx: IntegrationContext,
    items: unknown[],
    date?: string,
  ) {
    const summary = { created: 0, updated: 0, unchanged: 0, failed: 0 };
    const results: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      const externalId =
        item &&
        typeof item === 'object' &&
        typeof (item as { externalId?: unknown }).externalId === 'string'
          ? (item as { externalId: string }).externalId.trim()
          : null;
      if (externalId) seen.add(externalId);
      try {
        const parsed = await this.parse(
          AppointmentUpsertDto,
          item,
          `appointments[${index}].`,
        );
        if (date && parsed.date !== date)
          throw fail(
            'validation_failed',
            `Esta cita es del ${parsed.date}, no del ${date}.`,
            `appointments[${index}].date`,
          );
        const outcome = await this.upsertOne(ctx, parsed);
        const data = outcome.data as { created: boolean; changed: boolean };
        if (data.created) summary.created++;
        else if (data.changed) summary.updated++;
        else summary.unchanged++;
        results.push({
          externalId,
          ok: true,
          status: outcome.status,
          created: data.created,
          changed: data.changed,
        });
      } catch (error) {
        summary.failed++;
        const body = this.errorBody(error);
        results.push({
          externalId,
          ok: false,
          status: body.statusCode,
          error: body,
        });
      }
    }
    return { results, summary, seen };
  }

  private async replaceDay(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(ReplaceDayDto, raw);
    if (!isValidDate(input.date))
      throw fail('validation_failed', 'La fecha no existe.', 'date');
    const today = todayIn(ctx.business.timeZone);
    if (input.date < today)
      throw fail(
        'business_rule',
        `No se reemplaza la agenda de días pasados (${input.date}).`,
        'date',
      );
    return {
      status: 200,
      data: await this.replaceDayItems(ctx, input.date, input.appointments),
    };
  }

  /**
   * Reemplaza la agenda de un día con estas citas (sin el tope de 500 del
   * comando: el conector de SPEC-34 trae el día entero). Cancela solo las que
   * ESTA conexión creó y ya no vienen.
   */
  async replaceDayItems(
    ctx: IntegrationContext,
    date: string,
    items: unknown[],
    /** Vinieron pero no se pudieron leer: no se cancelan (SPEC-34). */
    keep: readonly string[] = [],
  ) {
    const today = todayIn(ctx.business.timeZone);
    const { results, summary, seen } = await this.processMany(ctx, items, date);

    // Solo las que ESTA conexión creó, de ese día, que sigan programadas.
    const stale = await this.manager.find(Appointment, {
      where: {
        businessId: ctx.business.id,
        date,
        origin: AppointmentOrigin.INTEGRATION,
        createdBy: ctx.integration.id,
        status: AppointmentStatus.SCHEDULED,
        externalId: Not(IsNull()),
      },
    });
    for (const id of keep) seen.add(id);
    const toCancel = stale.filter((a) => !seen.has(a.externalId as string));
    if (toCancel.length) {
      await this.manager.update(
        Appointment,
        {
          id: In(toCancel.map((a) => a.id)),
          status: AppointmentStatus.SCHEDULED,
        },
        {
          status: AppointmentStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelledBy: ctx.integration.id,
          cancelReason: CANCEL_MISSING,
        },
      );
      this.queuesOfToday(ctx.business.id, today, toCancel);
    }
    return {
      date,
      ...summary,
      cancelled: toCancel.length,
      cancelledIds: toCancel.map((a) => a.externalId),
      results,
    };
  }

  private async cancel(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(CancelDto, raw);
    const appointment = await this.appointmentByExternal(ctx, input.externalId);
    if (appointment.status !== AppointmentStatus.CANCELLED)
      await this.appointments.cancel(
        this.auth.actorOf(ctx),
        appointment.id,
        { reason: input.reason },
        null,
      );
    return {
      status: 200,
      data: { appointment: await this.appointmentOut(appointment.id) },
    };
  }

  private async getAppointment(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(ExternalIdDto, raw);
    const appointment = await this.appointmentByExternal(ctx, input.externalId);
    const ticket = await this.manager.findOne(Ticket, {
      where: { appointmentId: appointment.id },
      order: { createdAt: 'DESC' },
    });
    return {
      status: 200,
      data: {
        appointment: await this.appointmentOut(appointment.id),
        ticket: ticket ? await this.ticketOut(ticket.id) : null,
      },
    };
  }

  private async listAppointments(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(ListAppointmentsQueryDto, raw);
    const today = todayIn(ctx.business.timeZone);
    let days: string[];
    if (input.date) days = [input.date];
    else if (input.from || input.to) {
      const from = input.from ?? input.to!;
      const to = input.to ?? input.from!;
      if (!isValidDate(from) || !isValidDate(to) || from > to)
        throw fail(
          'validation_failed',
          'El periodo no es válido (from ≤ to).',
          'from',
        );
      days = daysBetween(from, to);
      if (days.length > MAX_RANGE_DAYS)
        throw fail(
          'validation_failed',
          `El periodo puede tener como mucho ${MAX_RANGE_DAYS} días.`,
          'to',
        );
    } else days = [today];
    const [rows, total] = await this.manager.findAndCount(Appointment, {
      where: {
        businessId: ctx.business.id,
        date: In(days),
        ...(input.status ? { status: input.status as AppointmentStatus } : {}),
      },
      relations: { professional: true, service: true },
      order: { startsAt: 'ASC', id: 'ASC' },
      take: input.limit ?? 100,
      skip: input.offset ?? 0,
    });
    const tz = ctx.business.timeZone;
    return {
      status: 200,
      data: {
        items: rows.map((a) =>
          appointmentShape(a, tz, refOf(a.professional), refOf(a.service)),
        ),
        total,
        limit: input.limit ?? 100,
        offset: input.offset ?? 0,
      },
    };
  }

  private async arrival(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(ExternalIdDto, raw);
    const appointment = await this.appointmentByExternal(ctx, input.externalId);
    const result = (await this.appointments.registerArrival(
      this.auth.actorOf(ctx),
      appointment.id,
      null,
    )) as {
      ticket: { id: string };
      alreadyRegistered: boolean;
    };
    return {
      status: result.alreadyRegistered ? 200 : 201,
      data: {
        appointment: await this.appointmentOut(appointment.id),
        ticket: await this.ticketOut(result.ticket.id),
        alreadyRegistered: result.alreadyRegistered,
      },
    };
  }

  private async walkIn(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(WalkInDto, raw);
    const service = await this.serviceByKey(
      ctx.business.id,
      input.serviceKey,
      'serviceKey',
    );
    const result = (await this.counter.issue(
      this.auth.actorOf(ctx),
      {
        serviceId: service.id,
        firstName: input.firstName,
        lastName: input.lastName,
      },
      null,
      true,
    )) as {
      ticket: { id: string };
      receipt: unknown;
    };
    return {
      status: 201,
      data: { ticket: await this.ticketOut(result.ticket.id) },
    };
  }

  private async listTickets(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(TicketsQueryDto, raw);
    const date = input.date ?? todayIn(ctx.business.timeZone);
    const tickets = await this.manager.find(Ticket, {
      where: { businessId: ctx.business.id, date },
      relations: {
        service: true,
        professional: true,
        office: true,
        appointment: true,
      },
      order: { arrivedAt: 'ASC' },
    });
    return {
      status: 200,
      data: { date, items: tickets.map((t) => this.ticketShapeOf(t)) },
    };
  }

  private async listEvents(
    ctx: IntegrationContext,
    raw: unknown,
  ): Promise<Outcome> {
    const input = await this.parse(EventsQueryDto, raw);
    return {
      status: 200,
      data: await this.events.list(
        ctx,
        input.after ?? null,
        input.limit ?? 100,
      ),
    };
  }

  // --- Apoyo ---

  private async appointmentByExternal(
    ctx: IntegrationContext,
    externalId: string,
  ) {
    const found = await this.manager.findOneBy(Appointment, {
      businessId: ctx.business.id,
      externalId,
    });
    if (!found)
      throw fail(
        'appointment_not_found',
        `No hay una cita con externalId "${externalId}".`,
        'externalId',
      );
    return found;
  }

  private async serviceByKey(businessId: string, key: string, field: string) {
    const found = await this.manager.findOneBy(Service, {
      businessId,
      externalKey: key,
    });
    if (!found)
      throw fail(
        'service_not_found',
        `No existe un servicio con la clave "${key}".`,
        field,
      );
    return found;
  }

  private async officeByKey(businessId: string, key: string) {
    const direct = await this.manager.findOneBy(Office, {
      businessId,
      externalKey: key,
    });
    if (direct) return direct;
    const alias = await this.manager.findOneBy(OfficeAlias, {
      businessId,
      externalKey: key,
    });
    const office = alias
      ? await this.manager.findOneBy(Office, { businessId, id: alias.officeId })
      : null;
    if (!office)
      throw fail(
        'office_not_found',
        `No existe un consultorio con la clave "${key}".`,
        'officeKey',
      );
    return office;
  }

  private queuesOfToday(
    businessId: string,
    today: string,
    refs: Array<{ date: string; serviceId: string; professionalId: string }>,
  ) {
    const ofToday = refs.filter((r) => r.date === today);
    if (ofToday.length) this.realtime.queuesChanged(businessId, ofToday);
  }

  async appointmentOut(id: string) {
    const a = await this.manager.findOneOrFail(Appointment, {
      where: { id },
      relations: { professional: true, service: true },
    });
    const { timeZone } = await this.timeZoneOf(a.businessId);
    return appointmentShape(
      a,
      timeZone,
      refOf(a.professional),
      refOf(a.service),
    );
  }

  async ticketOut(id: string) {
    const t = await this.manager.findOneOrFail(Ticket, {
      where: { id },
      relations: {
        service: true,
        professional: true,
        office: true,
        appointment: true,
      },
    });
    return this.ticketShapeOf(t);
  }

  private ticketShapeOf(t: Ticket) {
    return {
      ...ticketShape(t, {
        service: refOf(t.service),
        professional: refOf(t.professional),
        office: refOf(t.office),
        appointmentExternalId: t.appointment?.externalId ?? null,
      }),
      closedBy: closedByOf(t.closedBy),
    };
  }

  private async serviceOut(id: string) {
    const s = await this.manager.findOneByOrFail(Service, { id });
    return {
      ...refOf(s),
      queueMode: s.queueMode,
      isActive: s.isActive,
    };
  }

  private async professionalOut(id: string) {
    const p = await this.manager.findOneOrFail(Professional, { where: { id } });
    const s = await this.manager.findOneBy(Service, { id: p.serviceId });
    return {
      ...refOf(p),
      service: refOf(s) as Ref,
      shift: p.shift,
      isActive: p.isActive,
    };
  }

  private async officeOut(id: string) {
    const o = await this.manager.findOneByOrFail(Office, { id });
    const s = o.serviceId
      ? await this.manager.findOneBy(Service, { id: o.serviceId })
      : null;
    return { ...refOf(o), service: refOf(s), isActive: o.isActive };
  }

  private timeZoneOf(businessId: string) {
    return this.manager.findOneOrFail(Business, {
      where: { id: businessId },
      select: { id: true, timeZone: true },
    });
  }
}

function firstError(errors: ValidationError[], path = ''): [string, string] {
  const error = errors[0];
  const here = path + error.property;
  if (error.constraints) {
    const message = Object.values(error.constraints)[0];
    if (message.includes('should not exist'))
      return [here, `El campo "${here}" no existe en este comando.`];
    return [here, message];
  }
  if (error.children?.length) return firstError(error.children, `${here}.`);
  return [here, `El campo "${here}" no es válido.`];
}
