import { describe, expect, it } from 'vitest';
import { PLAN_CATALOG, UPGRADE_HIGHLIGHTS, backupsAllowed, type SubscriptionSnapshot } from './plans';

const baseSnapshot = (): SubscriptionSnapshot => ({
  plan: 'PRO',
  billingCycle: 'MONTHLY',
  status: 'ACTIVE',
  trialStartsAt: null,
  trialEndsAt: null,
  subscriptionEndsAt: null,
  daysLeftInTrial: null,
  isTrialExpired: false,
  lifecycleStage: null,
  trialProgressPct: null,
  limits: { maxUsers: 3, maxWarehouses: 2, maxSkus: 2000, maxIntegrations: 1 },
  features: {
    reports: true,
    purchaseOrders: true,
    integrations: true,
    api: false,
    vendorPortal: true,
    auditRbac: false,
    backups: true,
  },
});

describe('backupsAllowed', () => {
  it('allows Pro and Plus when feature flag is enabled', () => {
    expect(backupsAllowed(baseSnapshot())).toBe(true);
    expect(
      backupsAllowed({
        ...baseSnapshot(),
        plan: 'PLUS',
        features: { ...baseSnapshot().features, backups: true, api: true },
      }),
    ).toBe(true);
  });

  it('blocks Trial plans', () => {
    expect(
      backupsAllowed({
        ...baseSnapshot(),
        plan: 'TRIAL',
        features: { ...baseSnapshot().features, backups: false },
      }),
    ).toBe(false);
  });

  it('returns false when subscription is missing', () => {
    expect(backupsAllowed(null)).toBe(false);
    expect(backupsAllowed(undefined)).toBe(false);
  });
});

describe('PLAN_CATALOG', () => {
  const labels = (plan: keyof typeof PLAN_CATALOG, included: boolean) =>
    PLAN_CATALOG[plan].features.filter((feature) => feature.included === included).map((feature) => feature.label);

  // The numbers enforced by PLAN_LIMITS in the API's plan-config.ts.
  it('states each plan’s user, warehouse and SKU limits', () => {
    expect(labels('trial', true)).toEqual(expect.arrayContaining(['1 user', '1 warehouse', '100 SKUs']));
    expect(labels('pro', true)).toEqual(expect.arrayContaining(['Up to 3 users', '2 warehouses', '2,000 SKUs', '1 integration and manual backups']));
    expect(labels('plus', true)).toEqual(expect.arrayContaining(['Up to 5 users', '5 warehouses', '5,000 SKUs', '3 integrations']));
  });

  it('promises no plan anything unlimited', () => {
    const everything = [...Object.values(PLAN_CATALOG).flatMap((plan) => plan.features.map((feature) => feature.label)), ...UPGRADE_HIGHLIGHTS.map((item) => `${item.title} ${item.body}`)];
    expect(everything.join(' | ')).not.toMatch(/unlimited|no limits?/i);
  });

  it('shows what each plan leaves out: the trial has no POS, supplier portal, integrations or backups; Pro no dispatch, API access or audit logs', () => {
    expect(labels('trial', false)).toEqual(['POS and e-way bills', 'Contracts and supplier portal', 'Integrations and backups']);
    expect(labels('pro', false)).toEqual(['Dispatch, advanced accounting, API and audit logs']);
    expect(labels('pro', true)).toContain('Banking, TDS and GSTR-2B accounting');
    expect(labels('plus', true)).toContain('Budgets, fixed assets, multi-currency, e-invoicing');
    expect(labels('plus', true)).toEqual(expect.arrayContaining(['Enterprise reports, form studio, extensions', 'Scheduled and Google Drive backups']));
    expect(labels('pro', true)).toEqual(expect.arrayContaining(['POS and e-way bills', 'Contracts and supplier portal', 'Price lists, customer groups, serial numbers', '1 integration and manual backups']));
    expect(labels('plus', true)).toEqual(expect.arrayContaining(['Dispatch: pick lists and delivery notes', 'API keys and webhooks']));
    expect(labels('plus', false)).toEqual([]);
  });

  it('keeps the prices', () => {
    expect([PLAN_CATALOG.trial.monthlyDisplay, PLAN_CATALOG.pro.monthlyDisplay, PLAN_CATALOG.plus.monthlyDisplay]).toEqual([0, 399, 599]);
  });
});
