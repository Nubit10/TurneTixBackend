import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { SupportTicket } from '../support/entities/support-ticket.entity';
import { SupportStatus } from '../support/interfaces/support-status';
import { ClientReaderService } from './client-reader.service';
import { billingToday, NOTICE_DAYS } from './helpers/billing';
import { BillingPeriod, ClientStatus } from './interfaces/billing';
import { PaymentsService } from './payments.service';

/** Lo que pide atención, con lo más urgente primero. */
const ATTENTION: ClientStatus[] = [
  ClientStatus.RESTRICTED,
  ClientStatus.OVERDUE,
  ClientStatus.EXPIRING,
];

/** Un periodo gratuito pide atención cuando se está acabando. */
const needsAttention = (c: { status: ClientStatus; daysLeft: number | null }) =>
  ATTENTION.includes(c.status) ||
  (c.status === ClientStatus.TRIAL &&
    (c.daysLeft ?? 0) <= NOTICE_DAYS[BillingPeriod.MONTHLY]);

/** El resumen del dueño de Turnetix (SPEC-56). */
@Injectable()
export class OverviewService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly reader: ClientReaderService,
    private readonly payments: PaymentsService,
  ) {}

  async read() {
    const today = billingToday();
    const [clients, month, support] = await Promise.all([
      this.reader.read(),
      this.payments.findAll({ from: `${today.slice(0, 8)}01`, limit: 1 }),
      this.support(),
    ]);
    const byStatus = Object.fromEntries(
      Object.values(ClientStatus).map((status) => [
        status,
        clients.filter((c) => c.status === status).length,
      ]),
    ) as Record<ClientStatus, number>;

    const plans = new Map<string, { name: string; clients: number }>();
    for (const { plan } of clients)
      if (plan)
        plans.set(plan.id, {
          name: plan.name,
          clients: (plans.get(plan.id)?.clients ?? 0) + 1,
        });

    // Lo que entra al mes: los que tienen plan, sin los suspendidos ni los que
    // están en su periodo gratuito.
    const paying = clients.filter(
      (c) =>
        c.quote &&
        c.status !== ClientStatus.SUSPENDED &&
        c.status !== ClientStatus.TRIAL,
    );
    const late = paying.filter(
      (c) =>
        c.status === ClientStatus.OVERDUE ||
        c.status === ClientStatus.RESTRICTED,
    );
    const add = <T>(list: T[], value: (item: T) => number) =>
      list.reduce((sum, item) => sum + value(item), 0);
    const sites = clients.flatMap((c) => c.sites);

    return {
      today,
      clients: {
        total: clients.length,
        sites: sites.length,
        byStatus,
        byPlan: [...plans.values()].sort((a, b) => b.clients - a.clients),
      },
      attention: clients
        .filter(needsAttention)
        .sort((a, b) => (a.daysLeft ?? 0) - (b.daysLeft ?? 0))
        .map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          daysLeft: c.daysLeft,
          expiresOn: c.expiresOn,
          graceEndsOn: c.graceEndsOn,
          awaitingFirstPayment: c.awaitingFirstPayment,
          isTrial: c.isTrial,
          planName: c.plan?.name ?? null,
          amount: c.quote?.total ?? null,
        })),
      income: {
        /** Al mes, ya con los descuentos de cada periodo. */
        monthly: Math.round(
          add(paying, (c) => c.quote!.total / c.quote!.months),
        ),
        receivedThisMonth: month.summary.amount,
        advance: month.summary.advance,
        onTime: month.summary.onTime,
        late: month.summary.late,
        overdue: add(late, (c) => c.quote!.total),
        overdueClients: late.length,
      },
      users: {
        total: add(clients, (c) => c.users.total),
        active: add(clients, (c) => c.users.active),
        recent: add(clients, (c) => c.users.recent),
      },
      screens: {
        /** Los que pueden conectar; sin plan no hay tope y cuentan los que tienen. */
        contracted: add(sites, (s) => s.totalScreens ?? s.linkedScreens),
        linked: add(sites, (s) => s.linkedScreens),
        connected: add(sites, (s) => s.connectedScreens),
      },
      support,
    };
  }

  private async support() {
    const row = await this.manager
      .createQueryBuilder(SupportTicket, 't')
      .select('COUNT(*)::int', 'open')
      .addSelect('COUNT(*) FILTER (WHERE t.isPriority)::int', 'priority')
      .addSelect('COUNT(*) FILTER (WHERE t.unreadBySupport > 0)::int', 'unread')
      .where('t.status = :open', { open: SupportStatus.OPEN })
      .getRawOne<{ open: number; priority: number; unread: number }>();
    return row ?? { open: 0, priority: 0, unread: 0 };
  }
}
