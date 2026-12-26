import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { todayIn } from '../appointments/helpers/local-time';
import { requireBusiness } from '../auth/helpers/business-scope';
import { sitesByUser } from '../auth/helpers/site-reach';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../auth/interfaces/user-role';
import { PlanLimitsService } from '../plan-limits/plan-limits.service';
import { Ticket } from '../tickets/entities/ticket.entity';
import { ClientReaderService } from './client-reader.service';
import { Plan } from './entities/plan.entity';
import { basePlanName, myPlanOf, NO_PLAN } from './helpers/my-plan';

const ONLY_SEVERAL =
  'Esta pantalla es para quien administra varias sedes. Tú administras una.';

export interface TodayRow {
  waiting: number;
  inService: number;
  attended: number;
  absent: number;
  /** Del registro al primer llamado, en minutos. */
  waitAvg: number | null;
  /** Lo que lleva esperando el que más ha esperado. */
  longestWait: number | null;
}

const NOTHING: TodayRow = {
  waiting: 0,
  inService: 0,
  attended: 0,
  absent: 0,
  waitAvg: null,
  longestWait: null,
};

@Injectable()
export class MySitesService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly reader: ClientReaderService,
    private readonly planLimits: PlanLimitsService,
  ) {}

  /** Las sedes que lleva, con cómo va hoy cada una. Sin precios ni datos de pacientes. */
  async read(user: AuthenticatedUser) {
    const mine = await this.siteIdsOf(user);
    const organizationId = user.business?.organizationId;
    if (mine.length < 2 || !organizationId)
      throw new ForbiddenException(ONLY_SEVERAL);
    const client = await this.reader.one(organizationId);
    const own = client.sites.filter((s) => mine.includes(s.id));
    const sites = await Promise.all(
      own.map(async (s) => ({
        id: s.id,
        name: s.name,
        city: s.city,
        department: s.department,
        isActive: s.isActive,
        /** La sede en la que está ahora. */
        isCurrent: s.id === user.businessId,
        totalScreens: s.totalScreens,
        linkedScreens: s.linkedScreens,
        connectedScreens: s.connectedScreens,
        activeUsers: s.activeUsers,
        today: await this.todayOf(s.id, s.timeZone),
      })),
    );
    return { institution: client.name, sites };
  }

  /** El plan de su institución y lo que incluye, para el administrador y el dueño. Sin precios. */
  async plan(user: AuthenticatedUser) {
    const businessId = requireBusiness(user);
    const account = await this.planLimits.accountOf(businessId);
    if (!account) return NO_PLAN;
    const plan = account.organization.plan ?? null;
    const baseName = plan && basePlanName(plan.features)?.toLowerCase();
    const [client, plans] = await Promise.all([
      this.reader.one(account.organization.id),
      baseName ? this.manager.find(Plan) : Promise.resolve<Plan[]>([]),
    ]);
    const base = plans.find(
      (p) => p.id !== plan?.id && p.name.toLowerCase() === baseName,
    );
    // El dueño no está en ninguna sede: ve las de toda su institución.
    const viewer =
      user.role === UserRole.OWNER
        ? { businessId: null, siteIds: client.sites.map((s) => s.id) }
        : { businessId, siteIds: await this.siteIdsOf(user) };
    return myPlanOf(client, plan, viewer, base);
  }

  private async siteIdsOf(user: AuthenticatedUser) {
    const sites = await sitesByUser(this.manager, [user.id]);
    return (sites.get(user.id) ?? []).map((s) => s.id);
  }

  private async todayOf(
    businessId: string,
    timeZone: string,
  ): Promise<TodayRow> {
    const row = await this.manager
      .createQueryBuilder(Ticket, 't')
      .select(`COUNT(*) FILTER (WHERE t.status = 'WAITING')::int`, 'waiting')
      .addSelect(
        `COUNT(*) FILTER (WHERE t.status IN ('CALLED', 'IN_SERVICE'))::int`,
        'inService',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE t.status = 'ATTENDED')::int`,
        'attended',
      )
      .addSelect(`COUNT(*) FILTER (WHERE t.status = 'ABSENT')::int`, 'absent')
      .addSelect(
        `ROUND(AVG(EXTRACT(EPOCH FROM t.firstCalledAt - t.arrivedAt) / 60)
           FILTER (WHERE t.status <> 'CANCELLED' AND t.firstCalledAt >= t.arrivedAt))::int`,
        'waitAvg',
      )
      .addSelect(
        `FLOOR(MAX(EXTRACT(EPOCH FROM now() - t.arrivedAt) / 60)
           FILTER (WHERE t.status = 'WAITING' AND t.arrivedAt <= now()))::int`,
        'longestWait',
      )
      .where('t.businessId = :businessId AND t.date = :today', {
        businessId,
        today: todayIn(timeZone),
      })
      .getRawOne<TodayRow>();
    return row ?? NOTHING;
  }
}
