export type PlanId = 'trial' | 'pro' | 'plus';
export type BillingInterval = 'monthly' | 'yearly';

export const TRIAL_DAYS = 7;

/**
 * Every plan includes every feature with no limits; plans differ only in price and
 * billing. Mirrors PLAN_LIMITS and planAllowsFeature in the API's plan-config.ts.
 */
export const ALL_PLAN_FEATURES = [
  { label: 'Unlimited users', included: true },
  { label: 'Unlimited warehouses', included: true },
  { label: 'Unlimited SKUs', included: true },
  { label: 'Full stock management', included: true },
  { label: 'Purchasing, sales and invoicing', included: true },
  { label: 'Reports & advanced analytics', included: true },
  { label: 'Unlimited integrations', included: true },
  { label: 'Supplier portal', included: true },
  { label: 'Audit logs + RBAC', included: true },
  { label: 'Backups', included: true },
] as const;

export const PLAN_CATALOG = {
  trial: {
    id: 'trial' as const,
    name: 'Trial',
    badge: '7 days free',
    accent: 'blue',
    monthlyDisplay: 0,
    originalMonthly: null as number | null,
    features: ALL_PLAN_FEATURES,
    cta: 'Try now for Free',
  },
  pro: {
    id: 'pro' as const,
    name: 'Pro',
    badge: 'Most popular',
    accent: 'emerald',
    monthlyDisplay: 399,
    originalMonthly: 499,
    features: ALL_PLAN_FEATURES,
    cta: 'Get Pro',
  },
  plus: {
    id: 'plus' as const,
    name: 'Plus',
    badge: 'Full power',
    accent: 'violet',
    monthlyDisplay: 599,
    originalMonthly: 699,
    features: ALL_PLAN_FEATURES,
    cta: 'Get Plus',
  },
} as const;

export const UPGRADE_HIGHLIGHTS = [
  {
    title: 'Every feature on every plan',
    body: 'Trial, Pro and Plus include the same features: stock, purchasing, sales, invoicing, reports, integrations, the supplier portal, audit logs and backups.',
    accent: 'emerald',
  },
  {
    title: 'No limits on any plan',
    body: 'Unlimited users, warehouses, SKUs and integrations, whichever plan you are on.',
    accent: 'violet',
  },
  {
    title: 'Start free',
    body: 'The trial is free for 7 days with everything included. Subscribe when you are ready to keep your workspace and data.',
    accent: 'blue',
  },
  {
    title: 'Choose how you pay',
    body: 'Pick the plan and billing that suit you, monthly or yearly. Switching plans never adds or removes features.',
    accent: 'amber',
  },
] as const;

export function planPrice(plan: Exclude<PlanId, 'trial'>, interval: BillingInterval) {
  if (interval === 'monthly') {
    return PLAN_CATALOG[plan].monthlyDisplay;
  }
  return plan === 'pro' ? 349 : 549;
}

/** Savings of the yearly price vs. paying monthly; "up to" the best plan's. */
export function yearlySavingsLabel(plan?: Exclude<PlanId, 'trial'>) {
  const pct = (p: Exclude<PlanId, 'trial'>) =>
    Math.round((1 - planPrice(p, 'yearly') / PLAN_CATALOG[p].monthlyDisplay) * 1000) / 10;
  if (plan) return `Save ${pct(plan)}%`;
  return `Save up to ${Math.max(pct('pro'), pct('plus'))}%`;
}

export type SubscriptionSnapshot = {
  plan: 'TRIAL' | 'PRO' | 'PLUS';
  billingCycle: 'MONTHLY' | 'YEARLY' | null;
  status: 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'SUSPENDED';
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  subscriptionEndsAt: string | null;
  daysLeftInTrial: number | null;
  isTrialExpired: boolean;
  lifecycleStage: string | null;
  trialProgressPct: number | null;
  limits: { maxUsers: number | null; maxWarehouses: number | null; maxSkus: number | null; maxIntegrations?: number | null };
  features: {
    reports: boolean;
    purchaseOrders: boolean;
    rfqs?: boolean;
    contracts?: boolean;
    salesOrders?: boolean;
    salesQuotations?: boolean;
    invoices?: boolean;
    payments?: boolean;
    supplierPortal?: boolean;
    accounting?: boolean;
    integrations: boolean;
    api: boolean;
    vendorPortal: boolean;
    auditRbac: boolean;
    backups?: boolean;
  };
};

/** Backups come with every plan; the API turns the flag off only when the subscription is not active. */
export function backupsAllowed(sub: SubscriptionSnapshot | null | undefined): boolean {
  if (!sub) return false;
  return Boolean(sub.features?.backups ?? true);
}

export function planDisplayName(plan: SubscriptionSnapshot['plan']) {
  if (plan === 'PRO') return 'Pro';
  if (plan === 'PLUS') return 'Plus';
  return 'Trial';
}

export function subscriptionPlanTier(plan: SubscriptionSnapshot['plan'] | PlanId): number {
  const normalized = typeof plan === 'string' ? plan.toUpperCase() : plan;
  if (normalized === 'PLUS' || normalized === 'plus') return 2;
  if (normalized === 'PRO' || normalized === 'pro') return 1;
  return 0;
}
