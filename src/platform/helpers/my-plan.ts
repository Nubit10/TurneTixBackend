/** Lo que una institución ve de su propio plan (SPEC-60). Aquí nunca van precios. */
import type { ClientRow } from '../client-reader.service';
import type { Plan } from '../entities/plan.entity';
import { ClientStatus } from '../interfaces/billing';

type PlanForSale = Pick<
  Plan,
  | 'name'
  | 'description'
  | 'integration'
  | 'includedScreens'
  | 'siteIncludedScreens'
  | 'features'
>;

export interface MyPlan {
  institution: string;
  status: ClientStatus;
  daysLeft: number | null;
  startsOn: string | null;
  expiresOn: string | null;
  graceEndsOn: string | null;
  awaitingFirstPayment: boolean;
  /** Lo que tiene es su periodo gratuito, que termina en `expiresOn` (SPEC-64). */
  isTrial: boolean;
  plan: {
    name: string;
    description: string;
    integration: boolean;
    /** Los televisores que trae la sede principal. */
    includedScreens: number;
    /** Los que trae cada sede adicional. */
    siteIncludedScreens: number;
    features: string[];
    /** El plan que éste trae completo, con lo que no se repite arriba. */
    base: { name: string; features: string[] } | null;
  } | null;
  /** Las encendidas que administra quien pregunta; al dueño, todas (SPEC-65). */
  sites: {
    id: string;
    name: string;
    city: string | null;
    isCurrent: boolean;
    /** Los incluidos más los adicionales; null sin plan. */
    totalScreens: number | null;
    linkedScreens: number;
    activeUsers: number;
  }[];
}

const WHOLE_PLAN = /^todo lo del plan (.+?)\.?$/i;

/**
 * «Todo lo del plan Esencial» no le dice nada a quien no conoce ese plan: el
 * nombre del que hay que leer, o null.
 */
export const basePlanName = (features: string[]): string | null =>
  features.map((f) => WHOLE_PLAN.exec(f.trim())?.[1]).find(Boolean) ?? null;

/** Un negocio que todavía no es de ningún cliente. */
export const NO_PLAN: MyPlan = {
  institution: '',
  status: ClientStatus.NO_PLAN,
  daysLeft: null,
  startsOn: null,
  expiresOn: null,
  graceEndsOn: null,
  awaitingFirstPayment: false,
  isTrial: false,
  plan: null,
  sites: [],
};

export function myPlanOf(
  client: Pick<
    ClientRow,
    | 'name'
    | 'status'
    | 'daysLeft'
    | 'startsOn'
    | 'expiresOn'
    | 'graceEndsOn'
    | 'awaitingFirstPayment'
    | 'isTrial'
  > & {
    sites: Pick<
      ClientRow['sites'][number],
      | 'id'
      | 'name'
      | 'city'
      | 'isActive'
      | 'totalScreens'
      | 'linkedScreens'
      | 'activeUsers'
    >[];
  },
  plan: PlanForSale | null,
  viewer: { businessId: string | null; siteIds: string[] },
  base: Pick<Plan, 'name' | 'features'> | null = null,
): MyPlan {
  return {
    institution: client.name,
    status: client.status,
    daysLeft: client.daysLeft,
    startsOn: client.startsOn,
    expiresOn: client.expiresOn,
    graceEndsOn: client.graceEndsOn,
    awaitingFirstPayment: client.awaitingFirstPayment,
    isTrial: client.isTrial,
    plan: plan && {
      name: plan.name,
      description: plan.description,
      integration: plan.integration,
      includedScreens: plan.includedScreens,
      siteIncludedScreens: plan.siteIncludedScreens,
      features: base
        ? plan.features.filter((f) => !WHOLE_PLAN.test(f.trim()))
        : plan.features,
      base: base && {
        name: base.name,
        features: base.features.filter((f) => !plan.features.includes(f)),
      },
    },
    sites: client.sites
      .filter((s) => s.isActive && viewer.siteIds.includes(s.id))
      .map((s) => ({
        id: s.id,
        name: s.name,
        city: s.city,
        isCurrent: s.id === viewer.businessId,
        totalScreens: s.totalScreens,
        linkedScreens: s.linkedScreens,
        activeUsers: s.activeUsers,
      })),
  };
}
