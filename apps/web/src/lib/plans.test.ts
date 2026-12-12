import { describe, expect, it } from 'vitest';
import {
  PLAN_CATALOG,
  UPGRADE_HIGHLIGHTS,
  backupsAllowed,
  planDisplayName,
  subscriptionPlanName,
  subscriptionPricingVersion,
  subscriptionTrialDays,
  type SubscriptionSnapshot,
} from './plans';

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

  it('follows the plan flag for a trial too: the API gives a trial backups now, and an ended trial none', () => {
    const trial = { ...baseSnapshot(), plan: 'TRIAL' as const };
    expect(backupsAllowed({ ...trial, features: { ...trial.features, backups: true } })).toBe(true);
    expect(backupsAllowed({ ...trial, features: { ...trial.features, backups: false } })).toBe(false);
  });

  it('returns false when subscription is missing', () => {
    expect(backupsAllowed(null)).toBe(false);
    expect(backupsAllowed(undefined)).toBe(false);
  });
});

describe('PLAN_CATALOG', () => {
  const labels = (plan: keyof typeof PLAN_CATALOG, included: boolean) =>
    PLAN_CATALOG[plan].features.filter((feature) => feature.included === included).map((feature) => feature.label);

  // The numbers enforced by PLAN_LIMITS in the API's plan-config.ts (the same for everyone, whatever the pricing switch says).
  it('states each plan’s user, warehouse and SKU limits', () => {
    expect(labels('trial', true)).toEqual(expect.arrayContaining(['2 users', '1 warehouse', '500 SKUs', '1 integration']));
    expect(labels('pro', true)).toEqual(expect.arrayContaining(['Up to 3 users', '3 warehouses', '10,000 SKUs', '1 integration and manual backups']));
    expect(labels('plus', true)).toEqual(expect.arrayContaining(['Up to 6 users', '10 warehouses', '50,000 SKUs', '3 integrations']));
  });

  it('no longer states the old limits anywhere a customer reads them', () => {
    const everything = [...Object.values(PLAN_CATALOG).flatMap((plan) => plan.features.map((feature) => feature.label)), ...UPGRADE_HIGHLIGHTS.map((item) => `${item.title} ${item.body}`)].join(' | ');
    expect(everything).not.toMatch(/\b100 SKUs|\b2,000 SKUs|\b5,000 SKUs|\b1 user\b|\b5 users|25 invoices|25 bills/);
  });

  it('describes the trial as it now is: the Pro features without the workspace address and WhatsApp documents, and with document caps', () => {
    expect(labels('trial', true)).toEqual(expect.arrayContaining([
      'Everything in Pro, except accounting, your own workspace email address and documents on WhatsApp',
      'Up to 100 invoices, bills, payments, sales orders and purchase orders',
    ]));
  });

  it('promises no plan anything unlimited', () => {
    const everything = [...Object.values(PLAN_CATALOG).flatMap((plan) => plan.features.map((feature) => feature.label)), ...UPGRADE_HIGHLIGHTS.map((item) => `${item.title} ${item.body}`)];
    expect(everything.join(' | ')).not.toMatch(/unlimited|no limits?/i);
  });

  // The trial has the point of sale, the supplier portal, an integration and backups now (the API gives them to everyone).
  it('shows what each plan leaves out: the trial and Pro have no dispatch, e-invoicing, API access or audit logs; only the trial has no accounting', () => {
    expect(labels('trial', false)).toEqual(['Accounting (you can see it, not use it)', 'Dispatch, e-invoicing, API and audit logs']);
    expect(labels('pro', false)).toEqual(['Dispatch, e-invoicing, API and audit logs']);
    expect(labels('pro', true)).toContain('Full accounting: banking, TDS, budgets, fixed assets, multi-currency');
    expect(labels('plus', true)).toContain('E-invoicing');
    expect(labels('plus', true)).toEqual(expect.arrayContaining(['Enterprise reports, form studio, extensions', 'Scheduled and Google Drive backups']));
    expect(labels('pro', true)).toEqual(expect.arrayContaining(['POS and e-way bills', 'Contracts and supplier portal', 'Price lists, customer groups, serial numbers', '1 integration and manual backups']));
    expect(labels('plus', true)).toEqual(expect.arrayContaining(['Dispatch: pick lists and delivery notes', 'API keys and webhooks']));
    expect(labels('plus', false)).toEqual([]);
  });

  it('keeps the prices', () => {
    expect([PLAN_CATALOG.trial.monthlyDisplay, PLAN_CATALOG.pro.monthlyDisplay, PLAN_CATALOG.plus.monthlyDisplay]).toEqual([0, 399, 599]);
  });
});

describe('plan names by pricing version', () => {
  it('keeps today’s names without a version and names the 2027 plans Starter and Growth; the ids do not change', () => {
    expect(['TRIAL', 'PRO', 'PLUS'].map((id) => planDisplayName(id as 'PRO'))).toEqual(['Trial', 'Pro', 'Plus']);
    expect(['TRIAL', 'PRO', 'PLUS'].map((id) => planDisplayName(id as 'PRO', 'legacy'))).toEqual(['Trial', 'Pro', 'Plus']);
    expect(['TRIAL', 'PRO', 'PLUS'].map((id) => planDisplayName(id as 'PRO', '2027'))).toEqual(['Trial', 'Starter', 'Growth']);
    expect([planDisplayName('pro', '2027'), planDisplayName('plus', '2027')]).toEqual(['Starter', 'Growth']);
  });

  it('reads the version from the subscription, and anything else as today’s', () => {
    expect(subscriptionPricingVersion(undefined)).toBe('legacy');
    expect(subscriptionPricingVersion(null)).toBe('legacy');
    expect(subscriptionPricingVersion(baseSnapshot())).toBe('legacy');
    expect(subscriptionPricingVersion({ pricing: { version: '2027', planName: 'Starter', renewalDiscountPercent: null, trialDays: 15 } })).toBe('2027');
  });

  it('uses the server’s plan name only under the 2027 plans, so a legacy workspace never shows an Enterprise label early', () => {
    const labelled = { planName: 'Acme Enterprise', renewalDiscountPercent: null, trialDays: 15 };
    expect(subscriptionPlanName({ plan: 'PLUS', pricing: { ...labelled, version: '2027' } })).toBe('Acme Enterprise');
    expect(subscriptionPlanName({ plan: 'PLUS', pricing: { ...labelled, version: 'legacy' } })).toBe('Plus');
    expect(subscriptionPlanName({ plan: 'PRO' })).toBe('Pro');
  });

  it('takes the trial length from the subscription, else the 7 days of today’s plans', () => {
    expect(subscriptionTrialDays({ pricing: { version: '2027', planName: 'Trial', renewalDiscountPercent: null, trialDays: 15 } })).toBe(15);
    expect(subscriptionTrialDays(baseSnapshot())).toBe(7);
  });
});
