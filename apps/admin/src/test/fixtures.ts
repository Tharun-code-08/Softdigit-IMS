import type { ShopHealthPanel, TenantOverview } from '@/lib/overview-api';

/**
 * What the tenant page's overview panel loads, for a quiet tenant: nothing to warn about. For tests that open a tenant
 * page without being about the panel; pages/release3.test.tsx covers the panel itself.
 */
export function quietTenantOverview(companyId = 'c1'): TenantOverview {
  return {
    generatedAt: '2026-11-02T00:00:00.000Z',
    company: {
      id: companyId,
      companyName: 'Acme Retail',
      companyCode: 'ACME',
      createdAt: '2026-10-01T00:00:00.000Z',
      isActive: true,
      subscriptionPlan: 'PLUS',
      subscriptionStatus: 'ACTIVE',
      billingCycle: 'MONTHLY',
      trialStartsAt: null,
      trialEndsAt: null,
      subscriptionEndsAt: null,
      paidActivatedAt: '2026-10-01T00:00:00.000Z',
      mrrInr: 0,
    },
    users: { active: 1, signedIn30d: 1, lastSignInAt: null },
    recentSignIns: [],
    shops: { total: 1, active: 1 },
    config: { version: 3, publishedAt: '2026-11-01T00:00:00.000Z' },
    flags: [],
    ai: { monthStart: '2026-11-01T00:00:00.000Z', assistantMicros: 0, supportMicros: 0 },
    support: { open: 0, overdue: 0, total: 0, recent: [] },
    payments: { failed30d: 0, recent: [] },
    platformActions: [],
    signals: [],
    timeline: [],
  };
}

/** A shop health panel with nothing to report. */
export function quietShopPanel(): ShopHealthPanel {
  return {
    generatedAt: '2026-12-04T10:00:00.000Z',
    stage: 'ENGAGED',
    stageReason: '6 sign-ins in 30 days; 4 features used',
    snapshotDate: '2026-12-04',
    checklist: [],
    failedJobs7d: { total: 0, byQueue: [] },
    usage: [],
    nextRenewal: null,
    trialEndsAt: null,
    coupon: null,
    revenue: null,
  };
}
