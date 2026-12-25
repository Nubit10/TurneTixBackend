import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { signatureOf } from '../auth/helpers/business-scope';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { oneAtATime, STARTUP_LOCKS } from '../common/helpers/one-at-a-time';
import { EVENTS } from '../security/interfaces/security-events';
import { SecurityEventsService } from '../security/security-events.service';
import type {
  BillingSettingsDto,
  CreatePlanDto,
  UpdatePlanDto,
} from './dto/plan.dto';
import {
  BILLING_SETTINGS_ID,
  BillingSettings,
} from './entities/billing-settings.entity';
import { Organization } from './entities/organization.entity';
import { Plan } from './entities/plan.entity';
import { FIRST_PLANS } from './helpers/first-plans';

const PLAN_NOT_FOUND = 'El plan indicado no existe.';

/** Los planes, los descuentos y los días de plazo (SPEC-56). */
@Injectable()
export class PlansService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PlansService.name);

  constructor(
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
    @InjectRepository(BillingSettings)
    private readonly billing: Repository<BillingSettings>,
    private readonly dataSource: DataSource,
    private readonly securityEvents: SecurityEventsService,
  ) {}

  /** Idempotente: solo escribe lo que falta. */
  async onApplicationBootstrap() {
    await oneAtATime(this.dataSource, STARTUP_LOCKS.plans, () =>
      this.prepare(),
    );
  }

  private async prepare() {
    await this.billing
      .createQueryBuilder()
      .insert()
      .values({ id: BILLING_SETTINGS_ID })
      .orIgnore()
      .execute();
    if (!(await this.plans.count())) {
      await this.plans.save(this.plans.create(FIRST_PLANS));
      this.logger.log(`Planes de partida creados: ${FIRST_PLANS.length}.`);
    }
    await this.adoptOrphans();
  }

  /** Los negocios de antes de la SPEC-56 pasan a ser la única sede de su propio cliente. */
  private async adoptOrphans() {
    const orphans = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM businesses WHERE "organizationId" IS NULL`,
    );
    for (const { id } of orphans)
      await this.dataSource.query(
        `WITH client AS (
           INSERT INTO organizations (name, "mainSiteId")
           SELECT name, id FROM businesses
            WHERE id = $1 AND "organizationId" IS NULL
           RETURNING id
         )
         UPDATE businesses SET
           "organizationId" = (SELECT id FROM client),
           "contractedScreens" = GREATEST(1, (
             SELECT COUNT(*) FROM screen_devices WHERE "businessId" = $1))
         WHERE id = $1 AND EXISTS (SELECT 1 FROM client)`,
        [id],
      );
    if (orphans.length)
      this.logger.log(`Negocios unidos a su cliente: ${orphans.length}.`);
  }

  settings(): Promise<BillingSettings> {
    return this.billing.findOneByOrFail({ id: BILLING_SETTINGS_ID });
  }

  async read() {
    const [plans, settings, used] = await Promise.all([
      this.plans.find({ order: { position: 'ASC', createdAt: 'ASC' } }),
      this.settings(),
      this.dataSource
        .getRepository(Organization)
        .createQueryBuilder('o')
        .select('o.planId', 'planId')
        .addSelect('COUNT(*)::int', 'clients')
        .where('o.planId IS NOT NULL')
        .groupBy('o.planId')
        .getRawMany<{ planId: string; clients: number }>(),
    ]);
    const clients = new Map(used.map((u) => [u.planId, u.clients]));
    return {
      plans: plans.map((p) => ({
        ...publicPlan(p),
        clients: clients.get(p.id) ?? 0,
      })),
      settings: publicSettings(settings),
    };
  }

  async findPlan(id: string) {
    const plan = await this.plans.findOneBy({ id });
    if (!plan) throw new NotFoundException(PLAN_NOT_FOUND);
    return plan;
  }

  async create(user: AuthenticatedUser, dto: CreatePlanDto, ip: string | null) {
    await this.ensureNameFree(dto.name);
    const plan = await this.plans.save(
      this.plans.create({
        ...clean(dto),
        position: await this.plans.count(),
      }),
    );
    await this.record(user, ip, EVENTS.PLAN_CREADO, plan.name);
    return this.read();
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdatePlanDto,
    ip: string | null,
  ) {
    const plan = await this.findPlan(id);
    if (dto.name !== undefined) await this.ensureNameFree(dto.name, id);
    const before = { ...plan };
    const changes = clean(dto);
    await this.plans.save(this.plans.merge(plan, changes));
    // `merge` mezcla los arreglos por posición: la lista va entera.
    if (changes.features)
      await this.plans.update(id, { features: changes.features });
    const changed = (Object.keys(changes) as (keyof Plan)[]).filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(changes[key]),
    );
    if (changed.length)
      await this.record(user, ip, EVENTS.PLAN_ACTUALIZADO, plan.name, {
        cambio: changed,
        antes: Object.fromEntries(changed.map((k) => [k, before[k]])),
      });
    return this.read();
  }

  async updateSettings(
    user: AuthenticatedUser,
    dto: BillingSettingsDto,
    ip: string | null,
  ) {
    const before = publicSettings(await this.settings());
    await this.billing.update(BILLING_SETTINGS_ID, { ...dto });
    await this.record(
      user,
      ip,
      EVENTS.COBRO_ACTUALIZADO,
      'Descuentos y plazos',
      {
        antes: before,
      },
    );
    return this.read();
  }

  private async ensureNameFree(name: string, exceptId?: string) {
    const wanted = name.trim().toLowerCase();
    const plans = await this.plans.find({ select: { id: true, name: true } });
    if (plans.some((p) => p.id !== exceptId && p.name.toLowerCase() === wanted))
      throw new BadRequestException(`Ya hay un plan llamado "${name.trim()}".`);
  }

  private async record(
    user: AuthenticatedUser,
    ip: string | null,
    type: (typeof EVENTS)[keyof typeof EVENTS],
    identifier: string,
    detail?: Record<string, unknown>,
  ) {
    await this.securityEvents.record({
      ...signatureOf(user, ip),
      type,
      success: true,
      identifier,
      detail,
    });
  }
}

const clean = (dto: UpdatePlanDto): Partial<Plan> => {
  const { name, description, features, ...rest } = dto;
  const out: Partial<Plan> = {};
  for (const [key, value] of Object.entries(rest))
    if (value !== undefined) Object.assign(out, { [key]: value });
  if (name !== undefined) out.name = name.trim();
  if (description !== undefined) out.description = description.trim();
  if (features !== undefined)
    out.features = features.map((f) => f.trim()).filter(Boolean);
  return out;
};

export const publicPlan = (p: Plan) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  integration: p.integration,
  monthlyPrice: p.monthlyPrice,
  extraScreenPrice: p.extraScreenPrice,
  maxScreens: p.maxScreens,
  extraSitePrice: p.extraSitePrice,
  setupPrice: p.setupPrice,
  siteSetupPrice: p.siteSetupPrice,
  adsPrice: p.adsPrice,
  minimumMonthlyPrice: p.minimumMonthlyPrice,
  features: p.features,
  isActive: p.isActive,
});

export const publicSettings = (s: BillingSettings) => ({
  quarterlyDiscount: s.quarterlyDiscount,
  semiannualDiscount: s.semiannualDiscount,
  annualDiscount: s.annualDiscount,
  privateGraceDays: s.privateGraceDays,
  publicGraceDays: s.publicGraceDays,
});
