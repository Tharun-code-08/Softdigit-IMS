export type PlanId = 'trial' | 'pro' | 'plus';
export type BillingInterval = 'monthly' | 'yearly';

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
      { label: '1 user', included: true },
      { label: '1 warehouse', included: true },
      { label: '100 SKUs', included: true },
      { label: 'Stock, purchasing, sales and invoicing', included: true },
      { label: 'Reports on screen and core accounting (25 invoices, 25 bills)', included: true },
      { label: 'POS and e-way bills', included: false },
      { label: 'Contracts and supplier portal', included: false },
      { label: 'Integrations and backups', included: false },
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
      { label: '2 warehouses', included: true },
      { label: '2,000 SKUs', included: true },
      { label: 'Everything in Trial, plus report downloads', included: true },
      { label: 'POS and e-way bills', included: true },
      { label: 'Contracts and supplier portal', included: true },
      { label: 'Price lists, customer groups, serial numbers', included: true },
      { label: 'Banking, TDS and GSTR-2B accounting', included: true },
      { label: '1 integration and manual backups', included: true },
      { label: 'Dispatch, advanced accounting, API and audit logs', included: false },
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
      { label: 'Up to 5 users', included: true },
      { label: '5 warehouses', included: true },
      { label: '5,000 SKUs', included: true },
      { label: 'Everything in Pro', included: true },
      { label: '3 integrations', included: true },
      { label: 'Dispatch: pick lists and delivery notes', included: true },
      { label: 'Budgets, fixed assets, multi-currency, e-invoicing', included: true },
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
    body: 'The trial is for one person, one warehouse and 100 SKUs. Pro gives you 3 users, 2 warehouses and 2,000 SKUs.',
    accent: 'emerald',
  },
  {
    title: 'Pro: the counter, suppliers, banking and backups',
    body: 'Pro removes the trial’s document caps and adds the point of sale, e-way bills, supplier contracts and the supplier portal, price lists, serial numbers, bank reconciliation, TDS and GSTR-2B, one integration and backups of your data.',
    accent: 'blue',
  },
  {
    title: 'Plus: more people and more sites',
    body: 'Plus raises the limits to 5 users, 5 warehouses, 5,000 SKUs and 3 integrations.',
    accent: 'violet',
  },
  {
    title: 'Plus: dispatch, advanced accounting, API and audit',
    body: 'Dispatch with pick lists and delivery notes, budgets, fixed assets, multi-currency and e-invoicing, API keys, outbound webhooks, audit logs and role-based access control are only on Plus.',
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
    pos?: boolean;
    accountingStandard?: boolean;
    accountingAdvanced?: boolean;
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

export function backupsAllowed(sub: SubscriptionSnapshot | null | undefined): boolean {
  if (!sub) return false;
  if (sub.plan === 'TRIAL') return false;
  return Boolean(sub.features?.backups ?? (sub.plan === 'PRO' || sub.plan === 'PLUS'));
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
