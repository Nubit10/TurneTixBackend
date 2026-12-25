/** Lo que una institución ve de su propio plan (SPEC-60). Aquí nunca van precios. */
import type { ClientRow } from '../client-reader.service';
import type { Plan } from '../entities/plan.entity';
import { ClientStatus } from '../interfaces/billing';

type PlanForSale = Pick<
  Plan,
  | 'name'
  | 'description'
  | 'integration'
  | 'maxScreens'
  | 'features'
  | 'adsPrice'
>;

export interface MyPlan {
  institution: string;
  status: ClientStatus;
  daysLeft: number | null;
  startsOn: string | null;
  expiresOn: string | null;
  graceEndsOn: string | null;
  awaitingFirstPayment: boolean;
  plan: {
    name: string;
    description: string;
    integration: boolean;
    /** Por sede, sin autorización del dueño. */
    maxScreens: number;
    /** Publicidad en los televisores: va en el plan, o la contrataron aparte. */
    hasAds: boolean;
    features: string[];
    /** El plan que éste trae completo, con lo que no se repite arriba. */
    base: { name: string; features: string[] } | null;
  } | null;
  /** Todas las encendidas para el dueño; para otro administrador, solo la suya. */
  sites: {
    id: string;
    name: string;
    city: string | null;
    isCurrent: boolean;
    contractedScreens: number;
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
    | 'hasAds'
  > & {
    sites: Pick<
      ClientRow['sites'][number],
      | 'id'
      | 'name'
      | 'city'
      | 'isActive'
      | 'contractedScreens'
      | 'linkedScreens'
      | 'activeUsers'
    >[];
  },
  plan: PlanForSale | null,
  viewer: { businessId: string; seesAllSites: boolean },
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
    plan: plan && {
      name: plan.name,
      description: plan.description,
      integration: plan.integration,
      maxScreens: plan.maxScreens,
      hasAds: plan.adsPrice === 0 || client.hasAds,
      features: base
        ? plan.features.filter((f) => !WHOLE_PLAN.test(f.trim()))
        : plan.features,
      base: base && {
        name: base.name,
        features: base.features.filter((f) => !plan.features.includes(f)),
      },
    },
    sites: client.sites
      .filter((s) =>
        viewer.seesAllSites ? s.isActive : s.id === viewer.businessId,
      )
      .map((s) => ({
        id: s.id,
        name: s.name,
        city: s.city,
        isCurrent: s.id === viewer.businessId,
        contractedScreens: s.contractedScreens,
        linkedScreens: s.linkedScreens,
        activeUsers: s.activeUsers,
      })),
  };
}
