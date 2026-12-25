import {
  BillingPeriod,
  ClientKind,
  ClientStatus,
  PaymentTiming,
} from '../interfaces/billing';
import {
  accountState,
  addMonths,
  expiryNoticeFor,
  quoteOf,
  timingOf,
} from './billing';
import { FIRST_PLANS } from './first-plans';
import { codeFromName, freeCode } from './site-code';

const ESSENTIAL = FIRST_PLANS[0] as Required<(typeof FIRST_PLANS)[0]>;
const INTEGRATED = FIRST_PLANS[1] as Required<(typeof FIRST_PLANS)[1]>;
const DISCOUNTS = {
  quarterlyDiscount: 3,
  semiannualDiscount: 6,
  annualDiscount: 10,
};
const GRACE = { privateGraceDays: 15, publicGraceDays: 60 };

const quote = (
  plan: typeof ESSENTIAL,
  screens: number[],
  period = BillingPeriod.MONTHLY,
  more: { hasAds?: boolean; agreedMonthlyPrice?: number | null } = {},
) =>
  quoteOf(
    plan,
    { screens, period, hasAds: false, agreedMonthlyPrice: null, ...more },
    DISCOUNTS,
  );

describe('el precio (SPEC-56, regla 1)', () => {
  it('el plan trae un televisor; los demás suman', () => {
    expect(quote(ESSENTIAL, [1]).total).toBe(400_000);
    expect(quote(ESSENTIAL, [3]).total).toBe(500_000);
    expect(quote(INTEGRATED, [1]).total).toBe(600_000);
    expect(quote(INTEGRATED, [4]).total).toBe(750_000);
  });

  it('la primera sede paga el plan y las demás su valor de sede', () => {
    const two = quote(ESSENTIAL, [3, 2]);
    expect(two.monthly).toBe(750_000);
    expect(quote(ESSENTIAL, [3, 2], BillingPeriod.ANNUAL).total).toBe(
      8_100_000,
    );
  });

  it('el mensual no tiene descuento; los otros, sobre todo el periodo', () => {
    expect(quote(ESSENTIAL, [1]).discount).toBe(0);
    expect(quote(ESSENTIAL, [1], BillingPeriod.QUARTERLY).total).toBe(
      1_164_000,
    );
    expect(quote(ESSENTIAL, [1], BillingPeriod.SEMIANNUAL).total).toBe(
      2_256_000,
    );
    expect(quote(INTEGRATED, [1], BillingPeriod.ANNUAL).total).toBe(6_480_000);
  });

  it('el precio acordado manda sobre el de lista', () => {
    const agreed = quote(ESSENTIAL, [2], BillingPeriod.ANNUAL, {
      agreedMonthlyPrice: 350_000,
      hasAds: true,
    });
    expect(agreed.listMonthly).toBe(510_000);
    expect(agreed.monthly).toBe(350_000);
    expect(agreed.total).toBe(3_780_000);
  });
});

describe('los meses', () => {
  it('no corren el día, y el 31 vuelve a ser 31', () => {
    expect(addMonths('2027-01-15', 1)).toBe('2027-02-15');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-02-28', 1, 31)).toBe('2027-03-31');
    expect(addMonths('2027-11-30', 3)).toBe('2028-02-29');
    expect(addMonths('2027-06-10', 12)).toBe('2028-06-10');
  });
});

describe('el estado de la cuenta (reglas 3 y 4)', () => {
  const account = {
    planId: 'p',
    period: BillingPeriod.ANNUAL,
    kind: ClientKind.PRIVATE,
    expiresOn: '2027-03-31',
    suspendedAt: null as Date | null,
  };
  const on = (today: string, more: Partial<typeof account> = {}) =>
    accountState({ ...account, ...more }, GRACE, today).status;

  it('pasa por al día, por vencer, vencido y restringido', () => {
    expect(on('2027-02-28')).toBe(ClientStatus.ACTIVE);
    expect(on('2027-03-01')).toBe(ClientStatus.EXPIRING);
    expect(on('2027-03-31')).toBe(ClientStatus.EXPIRING);
    expect(on('2027-04-01')).toBe(ClientStatus.OVERDUE);
    expect(on('2027-04-15')).toBe(ClientStatus.OVERDUE);
    expect(on('2027-04-16')).toBe(ClientStatus.RESTRICTED);
  });

  it('el hospital público tiene 60 días de plazo', () => {
    const kind = ClientKind.PUBLIC;
    expect(on('2027-05-30', { kind })).toBe(ClientStatus.OVERDUE);
    expect(on('2027-05-31', { kind })).toBe(ClientStatus.RESTRICTED);
  });

  it('el mensual avisa 5 días antes, no todo el mes', () => {
    const period = BillingPeriod.MONTHLY;
    expect(on('2027-03-25', { period })).toBe(ClientStatus.ACTIVE);
    expect(on('2027-03-26', { period })).toBe(ClientStatus.EXPIRING);
  });

  it('suspendido manda sobre todo, y sin plan no hay estado', () => {
    expect(on('2027-01-01', { suspendedAt: new Date() })).toBe(
      ClientStatus.SUSPENDED,
    );
    expect(
      accountState({ ...account, planId: null }, GRACE, '2027-01-01'),
    ).toEqual({
      status: ClientStatus.NO_PLAN,
      daysLeft: null,
      graceEndsOn: null,
    });
  });

  it('avisa a los 30, 15 y 5 días y el día que vence, una vez cada uno', () => {
    let last: string | null = null;
    const sent: number[] = [];
    for (let d = 1; d <= 31; d += 1) {
      const notice = expiryNoticeFor(
        { ...account, lastExpiryNotice: last },
        `2027-03-${String(d).padStart(2, '0')}`,
      );
      if (notice) {
        last = notice.key;
        sent.push(notice.daysLeft);
      }
    }
    expect(sent).toEqual([30, 15, 5, 0]);
  });
});

describe('el pago (regla 5)', () => {
  it('es anticipado, a tiempo o atrasado según lo que cubre', () => {
    expect(timingOf('2027-01-10', '2027-01-15')).toEqual({
      timing: PaymentTiming.ADVANCE,
      days: 5,
    });
    expect(timingOf('2027-01-15', '2027-01-15').timing).toBe(
      PaymentTiming.ON_TIME,
    );
    expect(timingOf('2027-02-01', '2027-01-15')).toEqual({
      timing: PaymentTiming.LATE,
      days: 17,
    });
    expect(timingOf('2027-02-01', null).timing).toBeNull();
  });
});

describe('el código de la sede', () => {
  it('sale del nombre y no se repite', () => {
    expect(codeFromName('ESE Hospital San Rafael de Chinú')).toBe(
      'ese-hospital-san-rafael-de-chinu',
    );
    expect(codeFromName('S1')).toBe('sede-s1');
    expect(freeCode('norte', new Set(['norte', 'norte-2']))).toBe('norte-3');
  });
});
