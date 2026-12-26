import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { sitesByUser } from '../auth/helpers/site-reach';
import { UserRole } from '../auth/interfaces/user-role';
import { Business } from '../businesses/entities/business.entity';
import { RealtimeService } from '../realtime/realtime.service';
import { ScreenDevice } from '../screens/entities/screen-device.entity';
import {
  BILLING_SETTINGS_ID,
  BillingSettings,
} from './entities/billing-settings.entity';
import { Organization } from './entities/organization.entity';
import {
  accountState,
  billingToday,
  includedScreensOf,
  isTrial,
  quoteOf,
  siteMonthlyPrice,
} from './helpers/billing';

export const CLIENT_NOT_FOUND = 'El cliente indicado no existe.';
/** Una cuenta está en uso si entró en estos días. */
export const RECENT_DAYS = 30;

interface UserCount {
  businessId: string;
  total: number;
  active: number;
  recent: number;
}

/** Los clientes con sus sedes, su estado y lo que pagan (SPEC-56). Solo lee. */
@Injectable()
export class ClientReaderService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly realtime: RealtimeService,
  ) {}

  async one(id: string) {
    const [client] = await this.read([id]);
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
    return client;
  }

  /** Todos, o solo esos, por nombre. */
  async read(ids?: string[]) {
    const organizations = await this.manager.find(Organization, {
      ...(ids ? { where: { id: In(ids) } } : {}),
      relations: { plan: true },
      order: { name: 'ASC' },
    });
    if (!organizations.length) return [];
    const [settings, sites] = await Promise.all([
      this.manager.findOneByOrFail(BillingSettings, {
        id: BILLING_SETTINGS_ID,
      }),
      this.manager.find(Business, {
        where: { organizationId: In(organizations.map((o) => o.id)) },
        order: { createdAt: 'ASC' },
      }),
    ]);
    const siteIds = sites.map((s) => s.id);
    const [devices, users, owners, admins] = await Promise.all([
      this.devicesOf(siteIds),
      this.usersOf(siteIds),
      this.manager.find(User, {
        where: {
          role: UserRole.OWNER,
          organizationId: In(organizations.map((o) => o.id)),
        },
        order: { createdAt: 'ASC', fullName: 'ASC' },
      }),
      this.manager.find(User, {
        where: { role: UserRole.ADMIN, businessId: In(siteIds) },
        order: { createdAt: 'ASC', fullName: 'ASC' },
      }),
    ]);
    const reach = await sitesByUser(
      this.manager,
      admins.map((u) => u.id),
    );
    const today = billingToday();
    const since = Date.now() - RECENT_DAYS * 86_400_000;

    return organizations.map((o) => {
      const own = sites
        .filter((s) => s.organizationId === o.id)
        // La principal primero: es la que lleva el valor del plan.
        .sort((a, b) =>
          a.id === o.mainSiteId ? -1 : b.id === o.mainSiteId ? 1 : 0,
        );
      // Una sede apagada no se cobra; las que apagó la suspensión, sí.
      const billed = own.filter(
        (s) => s.isActive || o.suspendedSiteIds.includes(s.id),
      );
      const { plan } = o;
      const quote = plan
        ? quoteOf(
            plan,
            {
              extraScreens: billed.map((s) => s.extraScreens),
              period: o.period,
              agreedMonthlyPrice: o.agreedMonthlyPrice,
            },
            settings,
          )
        : null;
      const siteRows = own.map((s) => {
        const count = users.get(s.id);
        const linked = devices.get(s.id) ?? { linked: 0, connected: 0 };
        const isMain = s.id === own[0].id;
        const included = plan ? includedScreensOf(plan, isMain) : null;
        return {
          id: s.id,
          name: s.name,
          code: s.code,
          city: s.city,
          department: s.department,
          timeZone: s.timeZone,
          isActive: s.isActive,
          isMain,
          /** Los que ya trae esta sede; null sin plan (SPEC-65). */
          includedScreens: included,
          extraScreens: s.extraScreens,
          /** Los que puede conectar; null sin plan: no hay tope. */
          totalScreens: included === null ? null : included + s.extraScreens,
          linkedScreens: linked.linked,
          connectedScreens: linked.connected,
          monthlyPrice: plan
            ? siteMonthlyPrice(plan, s.extraScreens, s.id === billed[0]?.id)
            : null,
          users: count?.total ?? 0,
          activeUsers: count?.active ?? 0,
          recentUsers: count?.recent ?? 0,
          createdAt: s.createdAt,
        };
      });
      const ownOwners = owners.filter((u) => u.organizationId === o.id);
      const activeOwners = ownOwners.filter((u) => u.isActive);
      const sum = (key: 'users' | 'activeUsers' | 'recentUsers') =>
        siteRows.reduce((total, s) => total + s[key], 0);
      return {
        id: o.id,
        name: o.name,
        taxId: o.taxId,
        kind: o.kind,
        contactName: o.contactName,
        contactPhone: o.contactPhone,
        contactEmail: o.contactEmail,
        contractNumber: o.contractNumber,
        notes: o.notes,
        plan: plan
          ? {
              id: plan.id,
              name: plan.name,
              integration: plan.integration,
              includedScreens: plan.includedScreens,
              siteIncludedScreens: plan.siteIncludedScreens,
              minimumMonthlyPrice: plan.minimumMonthlyPrice,
            }
          : null,
        period: o.period,
        agreedMonthlyPrice: o.agreedMonthlyPrice,
        startsOn: o.startsOn,
        expiresOn: o.expiresOn,
        /** Tiene plan y todavía no se ha registrado su primer pago. */
        awaitingFirstPayment:
          !!plan && !!o.startsOn && o.startsOn === o.expiresOn,
        trialEndsOn: o.trialEndsOn,
        /** Está, o se quedó, en su periodo gratuito: todavía no paga. */
        isTrial: isTrial(o),
        ...accountState(o, settings, today),
        suspendedAt: o.suspendedAt,
        quote,
        sites: siteRows,
        /** El dueño de la institución: no administra ninguna sede. */
        owners: ownOwners.map(accountOf),
        /** Quién administra qué: `allSites` incluye las que se abran después. */
        admins: admins
          .filter((u) => own.some((s) => s.id === u.businessId))
          .map((u) => ({
            ...accountOf(u),
            allSites: !!u.organizationId,
            siteIds: (reach.get(u.id) ?? []).map((s) => s.id),
          })),
        /** Todas sus cuentas: las de las sedes y la del dueño. */
        users: {
          total: sum('users') + ownOwners.length,
          active: sum('activeUsers') + activeOwners.length,
          recent:
            sum('recentUsers') +
            activeOwners.filter((u) => (u.lastLoginAt?.getTime() ?? 0) > since)
              .length,
        },
        createdAt: o.createdAt,
      };
    });
  }

  /** Televisores vinculados y conectados ahora, por sede. */
  async devicesOf(siteIds: string[]) {
    const out = new Map<string, { linked: number; connected: number }>();
    if (!siteIds.length) return out;
    const devices = await this.manager.find(ScreenDevice, {
      where: { businessId: In(siteIds) },
      select: { id: true, businessId: true },
    });
    const connected = this.realtime.connectedDevices();
    for (const d of devices) {
      const row = out.get(d.businessId) ?? { linked: 0, connected: 0 };
      row.linked += 1;
      if (connected.has(d.id)) row.connected += 1;
      out.set(d.businessId, row);
    }
    return out;
  }

  /** Las cuentas que trabajan en cada sede (el dueño no): creadas, encendidas y en uso. */
  private async usersOf(siteIds: string[]) {
    if (!siteIds.length) return new Map<string, UserCount>();
    const rows = await this.manager
      .createQueryBuilder(User, 'u')
      .select('u.businessId', 'businessId')
      .addSelect('COUNT(*)::int', 'total')
      .addSelect('COUNT(*) FILTER (WHERE u.isActive)::int', 'active')
      .addSelect(
        `COUNT(*) FILTER (WHERE u.isActive AND u.lastLoginAt > now() - interval '${RECENT_DAYS} days')::int`,
        'recent',
      )
      .where('u.businessId IN (:...siteIds)', { siteIds })
      .andWhere('u.role <> :owner', { owner: UserRole.OWNER })
      .groupBy('u.businessId')
      .getRawMany<UserCount>();
    return new Map(rows.map((r) => [r.businessId, r]));
  }
}

const accountOf = (u: User) => ({
  id: u.id,
  fullName: u.fullName,
  username: u.username,
  isActive: u.isActive,
  lastLoginAt: u.lastLoginAt,
});

export type ClientRow = Awaited<
  ReturnType<ClientReaderService['read']>
>[number];
