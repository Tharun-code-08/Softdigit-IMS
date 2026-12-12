export type PlanId = 'trial' | 'pro' | 'plus';
export type BillingInterval = 'monthly' | 'yearly';
/** Which set of plans a workspace is on: today's (Trial, Pro, Plus) or the 2027 plans (Trial, Starter, Growth). */
export type PricingVersion = 'legacy' | '2027';

export const TRIAL_DAYS = 7;

/**
 * What the pricing cards say each plan includes. Mirrors PLAN_LIMITS and
 * planAllowsFeature in the API's plan-config.ts, which is what is enforced.
 */
export const PLAN_CATALOG = {
  trial: {
    id: 'trial' as const,
    name: 'Trial',
    badge: '7 days free',
    accent: 'blue',
    monthlyDisplay: 0,
    originalMonthly: null as number | null,
    features: [
      { label: '2 users', included: true },
      { label: '1 warehouse', included: true },
      { label: '500 SKUs', included: true },
      { label: '1 integration', included: true },
      { label: 'Everything in Pro, except accounting, your own workspace email address and documents on WhatsApp', included: true },
      { label: 'Up to 100 invoices, bills, payments, sales orders and purchase orders', included: true },
      { label: 'Accounting (you can see it, not use it)', included: false },
      { label: 'Dispatch, e-invoicing, API and audit logs', included: false },
    ],
    cta: 'Try now for Free',
  },
  pro: {
    id: 'pro' as const,
    name: 'Pro',
    badge: 'Most popular',
    accent: 'emerald',
    monthlyDisplay: 399,
    originalMonthly: 499,
    features: [
      { label: 'Up to 3 users', included: true },
      { label: '3 warehouses', included: true },
      { label: '10,000 SKUs', included: true },
      { label: 'Everything in Trial, with no document caps', included: true },
      { label: 'Your own email address on our domain and documents on WhatsApp', included: true },
      { label: 'POS and e-way bills', included: true },
      { label: 'Contracts and supplier portal', included: true },
      { label: 'Price lists, customer groups, serial numbers', included: true },
      { label: 'Full accounting: banking, TDS, budgets, fixed assets, multi-currency', included: true },
      { label: '1 integration and manual backups', included: true },
      { label: 'Dispatch, e-invoicing, API and audit logs', included: false },
    ],
    cta: 'Get Pro',
  },
  plus: {
    id: 'plus' as const,
    name: 'Plus',
    badge: 'Full power',
    accent: 'violet',
    monthlyDisplay: 599,
    originalMonthly: 699,
    features: [
      { label: 'Up to 6 users', included: true },
      { label: '10 warehouses', included: true },
      { label: '50,000 SKUs', included: true },
      { label: 'Everything in Pro', included: true },
      { label: '3 integrations', included: true },
      { label: 'Dispatch: pick lists and delivery notes', included: true },
      { label: 'E-invoicing', included: true },
      { label: 'Enterprise reports, form studio, extensions', included: true },
      { label: 'Scheduled and Google Drive backups', included: true },
      { label: 'API keys and webhooks', included: true },
      { label: 'Audit logs + RBAC', included: true },
      { label: 'Priority support', included: true },
    ],
    cta: 'Get Plus',
  },
} as const;

/**
 * The Enterprise card: no fixed price, the sales team quotes it. Kept apart from PLAN_CATALOG because
 * it is not a plan anyone can buy or be on (PlanId, limits and checkout know only trial, pro and plus).
 */
export const ENTERPRISE_PLAN = {
  name: 'Enterprise',
  badge: 'Custom',
  price: 'Custom, yearly',
  note: 'Quoted for your business',
  cta: 'Talk to us',
  features: [
    'Custom users, shops and SKUs',
    'Dedicated onboarding',
    'Training and data migration (quoted)',
    'A written reply-time agreement',
    'Custom integrations, scoped and quoted',
  ],
} as const;

export const UPGRADE_HIGHLIGHTS = [
  {
    title: 'Pro: room for a team',
    body: 'The trial is for two people, one warehouse and 500 SKUs. Pro gives you 3 users, 3 warehouses and 10,000 SKUs.',
    accent: 'emerald',
  },
  {
    title: 'Pro: no document caps, your own email and WhatsApp',
    body: 'The trial stops at 100 invoices, bills, payments, sales orders and purchase orders. Pro removes those caps and adds your own email address on our domain and documents on WhatsApp from your own number.',
    accent: 'blue',
  },
  {
    title: 'Plus: more people and more sites',
    body: 'Plus raises the limits to 6 users, 10 warehouses, 50,000 SKUs and 3 integrations.',
    accent: 'violet',
  },
  {
    title: 'Plus: dispatch, e-invoicing, API and audit',
    body: 'Dispatch with pick lists and delivery notes, e-invoicing, scheduled backups, API keys, outbound webhooks, audit logs and role-based access control are only on Plus.',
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

/** What the API says about the pricing rules of the signed-in workspace (billing/subscription `pricing`). */
export type SubscriptionPricing = {
  version: PricingVersion;
  /** The display name of the plan; an Enterprise customer's own label. */
  planName: string;
  /** Percent off the first yearly payment under the 2027 plans, for a workspace that paid the old prices; null when none. */
  renewalDiscountPercent: number | null;
  trialDays: number;
};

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
  /** Absent on an API that predates the 2027 plans: read as legacy. */
  pricing?: SubscriptionPricing;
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
    pos?: boolean;
    accountingStandard?: boolean;
    accountingAdvanced?: boolean;
    gstReturns?: boolean;
    einvoicing?: boolean;
    enterpriseReports?: boolean;
    customization?: boolean;
    backupAutomation?: boolean;
    reportExport?: boolean;
    integrations: boolean;
    api: boolean;
    vendorPortal: boolean;
    auditRbac: boolean;
    backups?: boolean;
  };
};

/** Whether the plan includes backups. The API decides: a trial has them too now (an ended trial has none). */
export function backupsAllowed(sub: SubscriptionSnapshot | null | undefined): boolean {
  if (!sub) return false;
  return Boolean(sub.features?.backups ?? (sub.plan === 'PRO' || sub.plan === 'PLUS'));
}

const PLAN_NAMES: Record<PricingVersion, Record<'TRIAL' | 'PRO' | 'PLUS', string>> = {
  legacy: { TRIAL: 'Trial', PRO: 'Pro', PLUS: 'Plus' },
  '2027': { TRIAL: 'Trial', PRO: 'Starter', PLUS: 'Growth' },
};

/**
 * The name a customer sees for a plan. The ids stay TRIAL, PRO and PLUS everywhere in code and in API payloads (PRO is
 * Starter and PLUS is Growth under the 2027 plans); only this name changes. Without a version it is today's name.
 */
export function planDisplayName(plan: SubscriptionSnapshot['plan'] | PlanId, version: PricingVersion = 'legacy'): string {
  return PLAN_NAMES[version][String(plan).toUpperCase() as 'TRIAL' | 'PRO' | 'PLUS'] ?? PLAN_NAMES[version].TRIAL;
}

/** Which plans a signed-in workspace is on: what its subscription says, else today's (a loading or failed request reads as legacy). */
export function subscriptionPricingVersion(sub: Pick<SubscriptionSnapshot, 'pricing'> | null | undefined): PricingVersion {
  return sub?.pricing?.version === '2027' ? '2027' : 'legacy';
}

/**
 * The name of the workspace's plan. Under the 2027 plans the server's own name is used (it carries an Enterprise
 * customer's label); under today's plans it is always Trial, Pro or Plus, as before.
 */
export function subscriptionPlanName(sub: Pick<SubscriptionSnapshot, 'plan' | 'pricing'>): string {
  const version = subscriptionPricingVersion(sub);
  return version === '2027' && sub.pricing?.planName ? sub.pricing.planName : planDisplayName(sub.plan, version);
}

/** The length of the trial: the workspace's own when the API says, else the 7 days of today's plans. */
export function subscriptionTrialDays(sub: Pick<SubscriptionSnapshot, 'pricing'> | null | undefined): number {
  return sub?.pricing?.trialDays ?? TRIAL_DAYS;
}

export function subscriptionPlanTier(plan: SubscriptionSnapshot['plan'] | PlanId): number {
  const normalized = typeof plan === 'string' ? plan.toUpperCase() : plan;
  if (normalized === 'PLUS' || normalized === 'plus') return 2;
  if (normalized === 'PRO' || normalized === 'pro') return 1;
  return 0;
}
