import { ClientStatus } from '../interfaces/billing';
import { FIRST_PLANS } from './first-plans';
import { basePlanName, myPlanOf } from './my-plan';

const site = (id: string, isActive = true) => ({
  id,
  name: `Sede ${id}`,
  city: 'Montería',
  isActive,
  totalScreens: 3,
  linkedScreens: 1,
  activeUsers: 3,
});

const CLIENT = {
  name: 'IPS Salud del Sinú',
  status: ClientStatus.ACTIVE,
  daysLeft: 20,
  startsOn: '2026-12-01',
  expiresOn: '2027-01-14',
  graceEndsOn: '2027-01-29',
  awaitingFirstPayment: false,
  isTrial: false,
  sites: [site('a'), site('b'), site('c', false)],
};
const [ESENCIAL, INTEGRADO] = FIRST_PLANS as Parameters<typeof myPlanOf>[1][];
const OWNER = { businessId: 'a', siteIds: ['a', 'b', 'c'] };

describe('mi plan', () => {
  it('dice qué plan es y qué incluye, sin un solo precio', () => {
    const mine = myPlanOf(CLIENT, ESENCIAL, OWNER);
    expect(mine.plan).toEqual({
      name: 'Esencial',
      description: ESENCIAL!.description,
      integration: false,
      includedScreens: 3,
      siteIncludedScreens: 2,
      features: ESENCIAL!.features,
      base: null,
    });
    expect(JSON.stringify(mine)).not.toMatch(/price|\d{2,3}_?000/i);
  });

  it('lo de «todo lo del plan Esencial» se dice, sin repetirlo', () => {
    expect(basePlanName(ESENCIAL!.features)).toBeNull();
    expect(basePlanName(INTEGRADO!.features)).toBe('Esencial');
    const { plan } = myPlanOf(CLIENT, INTEGRADO, OWNER, ESENCIAL);
    expect(plan!.features).not.toContain('Todo lo del plan Esencial');
    expect(plan!.base!.name).toBe('Esencial');
    expect(plan!.base!.features).toContain('Usuarios y médicos sin límite');
    expect(plan!.base!.features).not.toContain('Soporte técnico por chat');
  });

  it('ningún plan nombra la publicidad (SPEC-66)', () => {
    expect(JSON.stringify(FIRST_PLANS)).not.toMatch(/publicidad|ads/i);
  });

  it('cada administrador ve solo las encendidas que lleva', () => {
    const idsFor = (viewer: typeof OWNER) =>
      myPlanOf(CLIENT, ESENCIAL, viewer).sites.map((s) => s.id);
    expect(idsFor(OWNER)).toEqual(['a', 'b']);
    expect(idsFor({ businessId: 'b', siteIds: ['b'] })).toEqual(['b']);
  });

  it('dice que está en su periodo gratuito', () => {
    expect(myPlanOf(CLIENT, ESENCIAL, OWNER).isTrial).toBe(false);
    const trial = { ...CLIENT, status: ClientStatus.TRIAL, isTrial: true };
    expect(myPlanOf(trial, ESENCIAL, OWNER)).toMatchObject({
      status: ClientStatus.TRIAL,
      isTrial: true,
      expiresOn: '2027-01-14',
    });
  });

  it('sin plan no inventa nada', () => {
    expect(myPlanOf(CLIENT, null, OWNER).plan).toBeNull();
  });
});
