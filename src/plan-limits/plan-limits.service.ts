import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { Business } from '../businesses/entities/business.entity';
import {
  BILLING_SETTINGS_ID,
  BillingSettings,
} from '../platform/entities/billing-settings.entity';
import {
  accountState,
  billingToday,
  includedScreensOf,
  isTrial,
} from '../platform/helpers/billing';
import { ClientStatus } from '../platform/interfaces/billing';
import { ScreenDevice } from '../screens/entities/screen-device.entity';

export const PLAN_RESTRICTED = 'plan_restricted';
export const PLAN_SCREENS_FULL = 'plan_screens_full';

export type NewThing = 'usuarios' | 'consultorios' | 'televisores';

/**
 * Lo que el plan de una sede deja crear (SPEC-56, reglas 4 y 7). Un negocio
 * sin plan no tiene topes: así siguen los que ya existían.
 */
@Injectable()
export class PlanLimitsService {
  constructor(@InjectEntityManager() private readonly manager: EntityManager) {}

  async accountOf(businessId: string, m: EntityManager = this.manager) {
    const site = await m.findOne(Business, {
      where: { id: businessId },
      relations: { organization: { plan: true } },
    });
    const organization = site?.organization ?? null;
    if (!site || !organization) return null;
    const settings = await m.findOneBy(BillingSettings, {
      id: BILLING_SETTINGS_ID,
    });
    return {
      site,
      organization,
      ...accountState(
        organization,
        settings ?? { privateGraceDays: 15, publicGraceDays: 60 },
        billingToday(),
      ),
    };
  }

  /** 403 si terminó el plazo de pago: se sigue llamando, pero no se crea nada. */
  async assertCanCreate(businessId: string, what: NewThing) {
    const account = await this.accountOf(businessId);
    if (account?.status === ClientStatus.RESTRICTED)
      throw new ForbiddenException({
        statusCode: 403,
        code: PLAN_RESTRICTED,
        message: `${isTrial(account.organization) ? 'Terminó el periodo gratuito de la institución' : 'El plan de la institución está vencido'} y por ahora no se pueden crear ${what}. Los llamados siguen funcionando. Escríbenos por Soporte técnico.`,
      });
  }

  /** Dentro de la transacción que vincula: dos televisores a la vez no se pasan del tope. */
  async lockSite(m: EntityManager, businessId: string) {
    await m.findOne(Business, {
      where: { id: businessId },
      select: { id: true },
      lock: { mode: 'for_no_key_update' },
    });
  }

  /** 400 si ya están conectados los televisores del plan. */
  async assertScreenFree(businessId: string, m: EntityManager = this.manager) {
    const account = await this.accountOf(businessId, m);
    const plan = account?.organization.plan;
    if (!plan) return;
    const isMain = account.organization.mainSiteId === businessId;
    const total = includedScreensOf(plan, isMain) + account.site.extraScreens;
    const linked = await m.countBy(ScreenDevice, { businessId });
    if (linked >= total)
      throw new BadRequestException({
        statusCode: 400,
        code: PLAN_SCREENS_FULL,
        message: `Esta sede tiene ${total === 1 ? '1 televisor y ya está conectado' : `${total} televisores y ya están conectados`}. Desvincula uno, o pide uno adicional por Soporte técnico.`,
      });
  }
}
