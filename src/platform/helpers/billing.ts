/** Precios, vencimientos y estados de un cliente (SPEC-56). Funciones puras. */
import { addDays, todayIn } from '../../appointments/helpers/local-time';
import {
  BillingPeriod,
  ClientKind,
  ClientStatus,
  PaymentTiming,
} from '../interfaces/billing';

/** Los vencimientos son de la empresa: hora de Colombia. */
export const BILLING_TIME_ZONE = 'America/Bogota';
export const billingToday = (now = new Date()) =>
  todayIn(BILLING_TIME_ZONE, now);

export const MONTHS_OF: Record<BillingPeriod, number> = {
  [BillingPeriod.MONTHLY]: 1,
  [BillingPeriod.QUARTERLY]: 3,
  [BillingPeriod.SEMIANNUAL]: 6,
  [BillingPeriod.ANNUAL]: 12,
};

export interface Discounts {
  quarterlyDiscount: number;
  semiannualDiscount: number;
  annualDiscount: number;
}

export interface GraceDays {
  privateGraceDays: number;
  publicGraceDays: number;
}

/**
 * Los televisores que ya trae una sede: la principal, los del plan; cada una de
 * las demás, los de su propio paquete (SPEC-65).
 */
export const includedScreensOf = (
  plan: { includedScreens: number; siteIncludedScreens: number },
  isMain: boolean,
) => (isMain ? plan.includedScreens : plan.siteIncludedScreens);

export interface PlanPrices {
  monthlyPrice: number;
  extraScreenPrice: number;
  extraSitePrice: number;
}

export function discountOf(period: BillingPeriod, d: Discounts): number {
  switch (period) {
    case BillingPeriod.QUARTERLY:
      return d.quarterlyDiscount;
    case BillingPeriod.SEMIANNUAL:
      return d.semiannualDiscount;
    case BillingPeriod.ANNUAL:
      return d.annualDiscount;
    default:
      return 0;
  }
}

/**
 * Lo que vale una sede al mes: la primera lleva el valor del plan. Los
 * televisores incluidos no suman; solo los adicionales (SPEC-65).
 */
export const siteMonthlyPrice = (
  plan: PlanPrices,
  extraScreens: number,
  isMain: boolean,
) =>
  (isMain ? plan.monthlyPrice : plan.extraSitePrice) +
  extraScreens * plan.extraScreenPrice;

export interface Quote {
  /** Con los precios de lista. */
  listMonthly: number;
  /** Lo que paga al mes: el acordado, si lo hay. */
  monthly: number;
  months: number;
  discountPercent: number;
  discount: number;
  /** El valor de cada pago, con el descuento. */
  total: number;
}

export function quoteOf(
  plan: PlanPrices,
  options: {
    /** Televisores ADICIONALES de cada sede; la primera es la principal. */
    extraScreens: number[];
    period: BillingPeriod;
    agreedMonthlyPrice: number | null;
  },
  discounts: Discounts,
): Quote {
  const listMonthly = options.extraScreens.reduce(
    (sum, extra, i) => sum + siteMonthlyPrice(plan, extra, i === 0),
    0,
  );
  const monthly = options.agreedMonthlyPrice ?? listMonthly;
  const months = MONTHS_OF[options.period];
  const discountPercent = discountOf(options.period, discounts);
  const discount = Math.round((monthly * months * discountPercent) / 100);
  return {
    listMonthly,
    monthly,
    months,
    discountPercent,
    discount,
    total: monthly * months - discount,
  };
}

const DAY_MS = 86_400_000;
const utc = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Días de `from` a `to`; negativo si `to` ya pasó. */
export const daysUntil = (from: string, to: string) =>
  Math.round((utc(to) - utc(from)) / DAY_MS);

/**
 * Suma meses sin correr el día: quien empezó un 31 vence el último día de los
 * meses cortos y vuelve al 31 en los largos (`anchorDay`).
 */
export function addMonths(
  date: string,
  months: number,
  anchorDay = Number(date.slice(8)),
): string {
  const [year, month] = date.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(anchorDay, last));
  return first.toISOString().slice(0, 10);
}

/** Con cuántos días de anticipación se avisa. Con 30, el mensual estaría siempre por vencer. */
export const NOTICE_DAYS: Record<BillingPeriod, number> = {
  [BillingPeriod.MONTHLY]: 5,
  [BillingPeriod.QUARTERLY]: 15,
  [BillingPeriod.SEMIANNUAL]: 30,
  [BillingPeriod.ANNUAL]: 30,
};

export interface AccountDates {
  planId: string | null;
  period: BillingPeriod;
  kind: ClientKind;
  expiresOn: string | null;
  trialEndsOn: string | null;
  suspendedAt: Date | null;
}

/** Lo único que ha tenido es el periodo gratuito: todavía no paga (SPEC-64). */
export const isTrial = (
  account: Pick<AccountDates, 'planId' | 'expiresOn' | 'trialEndsOn'>,
) =>
  !!account.planId &&
  !!account.trialEndsOn &&
  account.trialEndsOn === account.expiresOn;

/** Los pagos se cuentan desde que terminó lo gratis, o desde el inicio. */
export const anchorDayOf = (account: {
  startsOn: string | null;
  trialEndsOn: string | null;
}): number | undefined => {
  const from = account.trialEndsOn ?? account.startsOn;
  return from ? Number(from.slice(8)) : undefined;
};

/** Días de aviso: un periodo gratuito es corto, aunque después pague anual. */
export const noticeDaysOf = (account: AccountDates) =>
  NOTICE_DAYS[isTrial(account) ? BillingPeriod.MONTHLY : account.period];

export const graceDaysOf = (kind: ClientKind, grace: GraceDays) =>
  kind === ClientKind.PUBLIC ? grace.publicGraceDays : grace.privateGraceDays;

export interface AccountState {
  status: ClientStatus;
  /** Días para el vencimiento; negativo si ya venció. Null sin plan. */
  daysLeft: number | null;
  /** El último día del plazo. */
  graceEndsOn: string | null;
}

export function accountState(
  account: AccountDates,
  grace: GraceDays,
  today: string,
): AccountState {
  const dated = account.planId !== null && account.expiresOn !== null;
  const daysLeft = dated ? daysUntil(today, account.expiresOn!) : null;
  const days = graceDaysOf(account.kind, grace);
  const graceEndsOn = dated ? addDays(account.expiresOn!, days) : null;
  const status = account.suspendedAt
    ? ClientStatus.SUSPENDED
    : daysLeft === null
      ? ClientStatus.NO_PLAN
      : daysLeft >= 0 && isTrial(account)
        ? ClientStatus.TRIAL
        : daysLeft > NOTICE_DAYS[account.period]
          ? ClientStatus.ACTIVE
          : daysLeft >= 0
            ? ClientStatus.EXPIRING
            : -daysLeft <= days
              ? ClientStatus.OVERDUE
              : ClientStatus.RESTRICTED;
  return { status, daysLeft, graceEndsOn };
}

/** Si el pago llegó antes, a tiempo o después de la fecha que cubre. */
export function timingOf(
  paidOn: string,
  coversFrom: string | null,
): { timing: PaymentTiming | null; days: number } {
  if (!coversFrom) return { timing: null, days: 0 };
  const days = daysUntil(coversFrom, paidOn);
  return {
    timing:
      days < 0
        ? PaymentTiming.ADVANCE
        : days > 0
          ? PaymentTiming.LATE
          : PaymentTiming.ON_TIME,
    days: Math.abs(days),
  };
}

const EXPIRY_NOTICES = [0, 5, 15, 30];

/**
 * El aviso que toca hoy, o null. Se guarda `fecha:días` para no repetirlo; si el
 * servidor estuvo apagado ese día, sale al siguiente.
 */
export function expiryNoticeFor(
  account: AccountDates & { lastExpiryNotice: string | null },
  today: string,
): { key: string; daysLeft: number } | null {
  if (account.suspendedAt || !account.planId || !account.expiresOn) return null;
  const daysLeft = daysUntil(today, account.expiresOn);
  if (daysLeft < 0 || daysLeft > noticeDaysOf(account)) return null;
  const threshold = EXPIRY_NOTICES.find((n) => daysLeft <= n)!;
  const key = `${account.expiresOn}:${threshold}`;
  return key === account.lastExpiryNotice ? null : { key, daysLeft };
}
