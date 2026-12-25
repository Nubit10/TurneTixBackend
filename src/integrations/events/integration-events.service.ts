import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, LessThan, MoreThan } from 'typeorm';
import { Business } from '../../businesses/entities/business.entity';
import { oneAtATime, STARTUP_LOCKS } from '../../common/helpers/one-at-a-time';
import { Office } from '../../offices/entities/office.entity';
import { Professional } from '../../professionals/entities/professional.entity';
import { Service } from '../../services/entities/service.entity';
import { Appointment } from '../../appointments/entities/appointment.entity';
import { Ticket } from '../../tickets/entities/ticket.entity';
import { IntegrationChange } from '../entities/integration-change.entity';
import { IntegrationDelivery } from '../entities/integration-delivery.entity';
import { IntegrationEvent } from '../entities/integration-event.entity';
import { IntegrationRequest } from '../entities/integration-request.entity';
import { Integration } from '../entities/integration.entity';
import { EventEnvelope, toEnvelope, wants } from '../helpers/envelope';
import { planEvents, Row } from '../helpers/event-plan';
import { fail } from '../helpers/integration-error';
import {
  appointmentShape,
  closedByOf,
  Ref,
  refOf,
  ticketShape,
} from '../helpers/shapes';
import { EVENT_ID, ulid } from '../helpers/ulid';
import { DeliveryStatus } from '../interfaces/delivery-status';
import { ConnectionsRegistry } from '../ws/connections.registry';
import type { IntegrationContext } from '../core/integration-auth.service';
import { CHANGE_TRIGGERS_SQL } from './change-triggers.sql';

export const EVENT_RETENTION_DAYS = 7;
const POLL_MS = 1_000;
const BATCH = 200;
const PURGE_EVERY_MS = 60 * 60_000;

/**
 * La SALIDA del adaptador (SPEC-32): lee la bandeja que llenan los
 * disparadores, arma cada evento una vez por negocio, lo guarda 7 días, crea
 * sus entregas de webhook y lo empuja a los WebSocket abiertos.
 */
@Injectable()
export class IntegrationEventsService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(IntegrationEventsService.name);
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private lastPurge = 0;
  /** El despachador de webhooks se suscribe para despertar al haber entregas. */
  onDeliveries: (() => void) | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly connections: ConnectionsRegistry,
  ) {}

  async onApplicationBootstrap() {
    await oneAtATime(this.dataSource, STARTUP_LOCKS.integrationTriggers, () =>
      this.dataSource.query(CHANGE_TRIGGERS_SQL),
    );
    this.timer = setInterval(() => void this.tick(), POLL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Para pruebas y para quien quiera no esperar el próximo segundo. */
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      while ((await this.processBatch()) === BATCH);
      if (Date.now() - this.lastPurge > PURGE_EVERY_MS) await this.purge();
    } catch (error) {
      this.logger.error(error instanceof Error ? error.stack : String(error));
    } finally {
      this.busy = false;
    }
  }

  private async processBatch(): Promise<number> {
    const published: Array<{ businessId: string; envelope: EventEnvelope }> =
      [];
    let created = 0;
    const count = await this.dataSource.transaction(async (m) => {
      const changes: IntegrationChange[] = await m
        .createQueryBuilder(IntegrationChange, 'c')
        .orderBy('c.id', 'ASC')
        .limit(BATCH)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();
      if (!changes.length) return 0;
      const lookup = new Lookup(m);
      for (const change of changes) {
        const planned = planEvents(change);
        for (const plan of planned) {
          const data = await this.dataOf(lookup, change, plan);
          if (!data) continue;
          const event = m.create(IntegrationEvent, {
            id: ulid(),
            businessId: change.businessId,
            type: plan.type,
            data,
            occurredAt: change.createdAt,
          });
          await m.save(IntegrationEvent, event);
          created += await this.queueDeliveries(m, lookup, event);
          const code = await lookup.businessCode(change.businessId);
          published.push({
            businessId: change.businessId,
            envelope: toEnvelope(event, code),
          });
        }
      }
      await m.delete(IntegrationChange, { id: In(changes.map((c) => c.id)) });
      return changes.length;
    });
    for (const { businessId, envelope } of published)
      this.connections.broadcast(businessId, envelope);
    if (created) this.onDeliveries?.();
    return count;
  }

  private async queueDeliveries(
    m: EntityManager,
    lookup: Lookup,
    event: IntegrationEvent,
  ) {
    const targets = (await lookup.integrations(event.businessId)).filter(
      (i) =>
        i.isActive &&
        i.webhookUrl &&
        !i.webhookDisabled &&
        i.scopes.includes('events:read') &&
        wants(i.events, event.type),
    );
    if (!targets.length) return 0;
    await m
      .createQueryBuilder()
      .insert()
      .into(IntegrationDelivery)
      .values(
        targets.map((i) => ({
          integrationId: i.id,
          eventId: event.id,
          eventType: event.type,
          status: DeliveryStatus.PENDING,
          nextAttemptAt: new Date(),
        })),
      )
      .orIgnore()
      .execute();
    return targets.length;
  }

  /** Arma `data` del evento con lo que dejó el disparador + nombres y claves. */
  private async dataOf(
    lookup: Lookup,
    change: IntegrationChange,
    plan: { type: string; changes?: string[] },
  ): Promise<Record<string, unknown> | null> {
    const row = change.after;
    const tz = await lookup.timeZone(change.businessId);
    if (change.source === 'appointments') {
      const appointment = appointmentShape(
        row as never,
        tz,
        await lookup.professional(str(row.professionalId)),
        await lookup.service(str(row.serviceId)),
      );
      if (plan.type === 'appointment.updated') {
        const before = change.before ?? {};
        return {
          appointment,
          changes: plan.changes,
          previous: {
            date: before.date,
            startsAt: before.startsAt
              ? new Date(before.startsAt as string).toISOString()
              : null,
            professional: await lookup.professional(str(before.professionalId)),
          },
        };
      }
      if (plan.type === 'appointment.cancelled')
        return { appointment, reason: row.cancelReason ?? null };
      if (plan.type === 'appointment.arrived') {
        const ticket = await lookup.ticketOfAppointment(str(row.id));
        return {
          appointment,
          ticket: ticket
            ? await this.ticketData(lookup, ticket as unknown as Row)
            : null,
        };
      }
      return { appointment };
    }
    if (change.source === 'tickets') {
      const ticket = await this.ticketData(lookup, row);
      if (plan.type === 'ticket.called')
        return { ticket, attempt: Number(row.timesCalled ?? 1) };
      if (plan.type === 'ticket.attended') {
        const start = row.servedAt ?? row.calledAt;
        const end = row.closedAt;
        return {
          ticket,
          durationSeconds:
            start && end
              ? Math.max(
                  0,
                  Math.round(
                    (Date.parse(end as string) - Date.parse(start as string)) /
                      1000,
                  ),
                )
              : null,
        };
      }
      if (plan.type === 'ticket.cancelled')
        return { ticket, closedBy: closedByOf(str(row.closedBy)) };
      return { ticket };
    }
    return null;
  }

  private async ticketData(lookup: Lookup, row: Row) {
    return {
      ...ticketShape(row as never, {
        service: await lookup.service(str(row.serviceId)),
        professional: await lookup.professional(str(row.professionalId)),
        office: await lookup.office(str(row.officeId)),
        appointmentExternalId: await lookup.appointmentExternalId(
          str(row.appointmentId),
        ),
      }),
      closedBy: closedByOf(str(row.closedBy)),
    };
  }

  /** `GET /events?after=` (y el comando `event.list`). */
  async list(ctx: IntegrationContext, after: string | null, limit: number) {
    const businessId = ctx.business.id;
    const subscribed = ctx.integration.events;
    const types = subscribed.includes('*') ? undefined : In(subscribed);
    const repo = this.dataSource.getRepository(IntegrationEvent);
    if (after) {
      if (!EVENT_ID.test(after))
        throw fail(
          'validation_failed',
          'El cursor "after" no es un id de evento.',
          'after',
        );
      const exists = await repo.existsBy({ businessId, id: after });
      if (!exists) {
        const oldest = await repo.findOne({
          where: { businessId },
          order: { id: 'ASC' },
          select: { id: true },
        });
        if (!oldest || after < oldest.id)
          throw fail(
            'cursor_expired',
            `Ese evento ya no existe (se guardan ${EVENT_RETENTION_DAYS} días). Relee con GET /appointments y /tickets y sigue sin cursor.`,
            'after',
          );
      }
      const rows = await repo.find({
        where: {
          businessId,
          id: MoreThan(after),
          ...(types ? { type: types } : {}),
        },
        order: { id: 'ASC' },
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      return {
        events: page.map((e) => toEnvelope(e, ctx.business.code)),
        next: page.length ? page[page.length - 1].id : after,
        hasMore: rows.length > limit,
      };
    }
    // Sin cursor: los últimos, en orden.
    const rows = await repo.find({
      where: { businessId, ...(types ? { type: types } : {}) },
      order: { id: 'DESC' },
      take: limit,
    });
    rows.reverse();
    const last = await repo.findOne({
      where: { businessId },
      order: { id: 'DESC' },
      select: { id: true },
    });
    return {
      events: rows.map((e) => toEnvelope(e, ctx.business.code)),
      next: rows.length ? rows[rows.length - 1].id : (last?.id ?? null),
      hasMore: false,
    };
  }

  /** Eventos después de un cursor, para reanudar un WebSocket. */
  async since(ctx: IntegrationContext, after: string, max = 1000) {
    const page = await this.list(ctx, after, Math.min(max, 500));
    return page.events;
  }

  async purge() {
    this.lastPurge = Date.now();
    const limit = new Date(Date.now() - EVENT_RETENTION_DAYS * 86_400_000);
    await this.dataSource
      .getRepository(IntegrationEvent)
      .delete({ occurredAt: LessThan(limit) });
    await this.dataSource
      .getRepository(IntegrationDelivery)
      .delete({ createdAt: LessThan(limit) });
    await this.dataSource
      .getRepository(IntegrationRequest)
      .delete({ createdAt: LessThan(new Date(Date.now() - 86_400_000)) });
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : null);

/** Lecturas de apoyo con memoria dentro de un lote. */
class Lookup {
  private readonly cache = new Map<string, unknown>();
  constructor(private readonly m: EntityManager) {}

  private async once<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const value = await load();
    this.cache.set(key, value);
    return value;
  }

  timeZone(businessId: string) {
    return this.business(businessId).then(
      (b) => b?.timeZone ?? 'America/Bogota',
    );
  }
  businessCode(businessId: string) {
    return this.business(businessId).then((b) => b?.code ?? '');
  }
  private business(id: string) {
    return this.once(`b:${id}`, () =>
      this.m.findOne(Business, {
        where: { id },
        select: { id: true, code: true, timeZone: true },
      }),
    );
  }
  integrations(businessId: string) {
    return this.once(`i:${businessId}`, () =>
      this.m.find(Integration, { where: { businessId } }),
    );
  }
  professional(id: string | null): Promise<Ref | null> {
    return id
      ? this.once(`p:${id}`, async () =>
          refOf(await this.m.findOneBy(Professional, { id })),
        )
      : Promise.resolve(null);
  }
  service(id: string | null): Promise<Ref | null> {
    return id
      ? this.once(`s:${id}`, async () =>
          refOf(await this.m.findOneBy(Service, { id })),
        )
      : Promise.resolve(null);
  }
  office(id: string | null): Promise<Ref | null> {
    return id
      ? this.once(`o:${id}`, async () =>
          refOf(await this.m.findOneBy(Office, { id })),
        )
      : Promise.resolve(null);
  }
  appointmentExternalId(id: string | null): Promise<string | null> {
    return id
      ? this.once(
          `a:${id}`,
          async () =>
            (
              await this.m.findOne(Appointment, {
                where: { id },
                select: { id: true, externalId: true },
              })
            )?.externalId ?? null,
        )
      : Promise.resolve(null);
  }
  ticketOfAppointment(appointmentId: string | null) {
    return appointmentId
      ? this.m.findOne(Ticket, {
          where: { appointmentId },
          order: { createdAt: 'DESC' },
        })
      : Promise.resolve(null);
  }
}
