import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { User } from '../auth/entities/user.entity';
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
    const [devices, users, owners] = await Promise.all([
      this.devicesOf(siteIds),
      this.usersOf(siteIds),
      this.manager.find(User, {
        where: { organizationId: In(organizations.map((o) => o.id)) },
        order: { createdAt: 'ASC' },
      }),
    ]);
    const today = billingToday();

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
              screens: billed.map((s) => s.contractedScreens),
              hasAds: o.hasAds,
              period: o.period,
              agreedMonthlyPrice: o.agreedMonthlyPrice,
            },
            settings,
          )
        : null;
      const siteRows = own.map((s) => {
        const count = users.get(s.id);
        const linked = devices.get(s.id) ?? { linked: 0, connected: 0 };
        return {
          id: s.id,
          name: s.name,
          code: s.code,
          city: s.city,
          department: s.department,
          timeZone: s.timeZone,
          isActive: s.isActive,
          isMain: s.id === own[0].id,
          contractedScreens: s.contractedScreens,
          linkedScreens: linked.linked,
          connectedScreens: linked.connected,
          /** Más televisores que los del plan: lo autorizó el dueño. */
          abovePlan: !!plan && s.contractedScreens > plan.maxScreens,
          monthlyPrice: plan
            ? siteMonthlyPrice(
                plan,
                s.contractedScreens,
                s.id === billed[0]?.id,
              )
            : null,
          users: count?.total ?? 0,
          activeUsers: count?.active ?? 0,
          recentUsers: count?.recent ?? 0,
          createdAt: s.createdAt,
        };
      });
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
              maxScreens: plan.maxScreens,
              minimumMonthlyPrice: plan.minimumMonthlyPrice,
            }
          : null,
        period: o.period,
        hasAds: o.hasAds,
        agreedMonthlyPrice: o.agreedMonthlyPrice,
        startsOn: o.startsOn,
        expiresOn: o.expiresOn,
        /** Tiene plan y todavía no se ha registrado su primer pago. */
        awaitingFirstPayment:
          !!plan && !!o.startsOn && o.startsOn === o.expiresOn,
        ...accountState(o, settings, today),
        suspendedAt: o.suspendedAt,
        quote,
        sites: siteRows,
        owners: owners
          .filter((u) => u.organizationId === o.id)
          .map((u) => ({
            id: u.id,
            fullName: u.fullName,
            username: u.username,
            isActive: u.isActive,
            lastLoginAt: u.lastLoginAt,
          })),
        users: {
          total: sum('users'),
          active: sum('activeUsers'),
          recent: sum('recentUsers'),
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

  /** Cuentas creadas, encendidas y las que entraron hace poco, por sede. */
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
      .groupBy('u.businessId')
      .getRawMany<UserCount>();
    return new Map(rows.map((r) => [r.businessId, r]));
  }
}

export type ClientRow = Awaited<
  ReturnType<ClientReaderService['read']>
>[number];
