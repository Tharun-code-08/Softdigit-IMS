import { describe, expect, it } from 'vitest';
import { ALL_PLAN_FEATURES, PLAN_CATALOG, UPGRADE_HIGHLIGHTS, backupsAllowed, type SubscriptionSnapshot } from './plans';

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
  limits: { maxUsers: 10, maxWarehouses: 3, maxSkus: null },
  features: {
    reports: true,
    purchaseOrders: true,
    integrations: true,
    api: false,
    vendorPortal: false,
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

  it('allows a running Trial too: every plan includes backups', () => {
    expect(backupsAllowed({ ...baseSnapshot(), plan: 'TRIAL', features: { ...baseSnapshot().features, backups: true } })).toBe(true);
  });

  it('follows the API when it turns backups off (an ended trial or lapsed plan)', () => {
    expect(backupsAllowed({ ...baseSnapshot(), plan: 'TRIAL', isTrialExpired: true, features: { ...baseSnapshot().features, backups: false } })).toBe(false);
  });

  it('returns false when subscription is missing', () => {
    expect(backupsAllowed(null)).toBe(false);
    expect(backupsAllowed(undefined)).toBe(false);
  });
});

describe('PLAN_CATALOG', () => {
  it('lists the same features on every plan, all included', () => {
    for (const plan of Object.values(PLAN_CATALOG)) {
      expect(plan.features).toEqual(ALL_PLAN_FEATURES);
      expect(plan.features.every((feature) => feature.included)).toBe(true);
    }
  });

  it('has no plan limits or "not included" rows in the feature list', () => {
    const labels = ALL_PLAN_FEATURES.map((feature) => feature.label).join(' | ');
    expect(labels).toMatch(/Unlimited users/);
    expect(labels).toMatch(/Unlimited warehouses/);
    expect(labels).toMatch(/Unlimited SKUs/);
    expect(labels).not.toMatch(/\b(max|limit)\b|\b\d+ (users|warehouses?|SKUs?)\b/i);
  });

  it('keeps prices and billing as the only differences', () => {
    expect([PLAN_CATALOG.trial.monthlyDisplay, PLAN_CATALOG.pro.monthlyDisplay, PLAN_CATALOG.plus.monthlyDisplay]).toEqual([0, 399, 599]);
    expect(UPGRADE_HIGHLIGHTS.map((item) => item.title)).toContain('Every feature on every plan');
  });
});
