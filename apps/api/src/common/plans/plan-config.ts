import { BillingCycle, SubscriptionPlan } from '@prisma/client';

export type PlanId = 'trial' | 'pro' | 'plus';
export type BillingInterval = 'monthly' | 'yearly';

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.round(value);
}

/** Trial access duration in days (env: TRIAL_DAYS, default 7). */
export function getTrialDays(): number {
  return parsePositiveInt(process.env.TRIAL_DAYS, 7);
}

/** Nurture email horizon — may exceed trial access (env: TRIAL_NURTURE_DAYS, default 90). */
export function getTrialNurtureDays(): number {
  return parsePositiveInt(process.env.TRIAL_NURTURE_DAYS, 90);
}

/** @deprecated Use getTrialDays() for env-aware trial length. */
export const TRIAL_DAYS = getTrialDays();

/**
 * Per-plan quotas; null is unlimited. maxIntegrations counts integration
 * connections (#240): Trial has none, Pro two, Plus unlimited (still under
 * MAX_CONNECTIONS_PER_COMPANY, the abuse guard).
 */
export const PLAN_LIMITS = {
  TRIAL: { maxUsers: 2, maxWarehouses: 1, maxSkus: 100, maxIntegrations: 0 as number | null },
  PRO: { maxUsers: 10, maxWarehouses: 3, maxSkus: null as number | null, maxIntegrations: 2 as number | null },
  PLUS: { maxUsers: null as number | null, maxWarehouses: null as number | null, maxSkus: null as number | null, maxIntegrations: null as number | null },
} as const;

/**
 * Data import quotas per plan (E21). Enforced by ImportQuotaService on the
 * server; a company can be given different limits by a platform admin through
 * the `import_limits_v1:company:<id>` system setting (see import-quota.service).
 * `domains` lists the import domains the plan may use; `templates` whether
 * industry templates may be installed.
 */
export type ImportLimits = {
  maxFileBytes: number;
  maxRowsPerImport: number;
  maxImportsPerMonth: number;
  maxConcurrentImports: number;
  domains: readonly ('PRODUCTS' | 'SUPPLIERS' | 'CUSTOMERS' | 'OPENING_STOCK' | 'OPENING_BALANCES')[];
  templates: boolean;
};

const ALL_IMPORT_DOMAINS = ['PRODUCTS', 'SUPPLIERS', 'CUSTOMERS', 'OPENING_STOCK', 'OPENING_BALANCES'] as const;

export const IMPORT_LIMITS: Record<SubscriptionPlan, ImportLimits> = {
  // A trial must be able to onboard, so every domain is open, at a small scale.
  TRIAL: { maxFileBytes: 2 * 1024 * 1024, maxRowsPerImport: 1_000, maxImportsPerMonth: 20, maxConcurrentImports: 1, domains: ALL_IMPORT_DOMAINS, templates: true },
  PRO: { maxFileBytes: 10 * 1024 * 1024, maxRowsPerImport: 20_000, maxImportsPerMonth: 200, maxConcurrentImports: 3, domains: ALL_IMPORT_DOMAINS, templates: true },
  PLUS: { maxFileBytes: 25 * 1024 * 1024, maxRowsPerImport: 50_000, maxImportsPerMonth: 1_000, maxConcurrentImports: 5, domains: ALL_IMPORT_DOMAINS, templates: true },
};

export const PLAN_PRICING = {
  pro: {
    monthly: { display: 399, original: 499, paise: 39900 },
    yearly: { displayPerMonth: 349, paiseTotal: 349 * 12 * 100 },
  },
  plus: {
    monthly: { display: 599, original: 699, paise: 59900 },
    yearly: { displayPerMonth: 549, paiseTotal: 549 * 12 * 100 },
  },
} as const;

export function orderAmountPaise(plan: Exclude<PlanId, 'trial'>, interval: BillingInterval): number {
  const pricing = PLAN_PRICING[plan][interval];
  return 'paiseTotal' in pricing ? pricing.paiseTotal : pricing.paise;
}

export function toSubscriptionPlan(plan: PlanId): SubscriptionPlan {
  if (plan === 'pro') return SubscriptionPlan.PRO;
  if (plan === 'plus') return SubscriptionPlan.PLUS;
  return SubscriptionPlan.TRIAL;
}

export function toBillingCycle(interval: BillingInterval): BillingCycle {
  return interval === 'yearly' ? BillingCycle.YEARLY : BillingCycle.MONTHLY;
}

export function subscriptionEndDate(plan: SubscriptionPlan, cycle: BillingCycle, from = new Date()): Date {
  const end = new Date(from);
  if (cycle === BillingCycle.YEARLY) {
    end.setFullYear(end.getFullYear() + 1);
  } else {
    end.setMonth(end.getMonth() + 1);
  }
  return end;
}

export function trialEndDate(from = new Date()): Date {
  const end = new Date(from);
  end.setDate(end.getDate() + getTrialDays());
  return end;
}

export function subscriptionPlanTier(plan: SubscriptionPlan): number {
  if (plan === SubscriptionPlan.PLUS) return 2;
  if (plan === SubscriptionPlan.PRO) return 1;
  return 0;
}

export function isDowngrade(current: SubscriptionPlan, target: SubscriptionPlan): boolean {
  return subscriptionPlanTier(target) < subscriptionPlanTier(current);
}

export type PlanFeature =
  | 'reports'
  | 'purchase_orders'
  | 'integrations'
  | 'api'
  | 'vendor_portal'
  | 'audit_rbac'
  | 'rfqs'
  | 'contracts'
  | 'sales_orders'
  | 'sales_quotations'
  | 'invoices'
  | 'payments'
  | 'supplier_portal'
  | 'backups'
  | 'accounting';

/**
 * Plus-only features, as the pricing says (#240). supplier_portal and
 * vendor_portal are one feature: the portal suppliers quote through. api is
 * reserved for API keys, which do not exist yet, so nothing checks it.
 */
const PLUS_ONLY: ReadonlySet<PlanFeature> = new Set(['api', 'vendor_portal', 'supplier_portal', 'audit_rbac']);

export function planAllowsFeature(plan: SubscriptionPlan, feature: PlanFeature): boolean {
  if (plan === SubscriptionPlan.PLUS) return true;
  if (plan === SubscriptionPlan.PRO) {
    // Pro blocks: API, the vendor (supplier) portal, audit logs and RBAC; allows the rest (#240).
    return !PLUS_ONLY.has(feature);
  }
  // Trial: only allowed features are those enforced elsewhere (core stock flows), everything here is gated.
  return false;
}

/** What a refusal of `feature` asks for: any paid plan, or Plus when Pro does not have it either. */
export function planNeededFor(feature: PlanFeature): 'a paid plan' | 'the Plus plan' {
  return planAllowsFeature(SubscriptionPlan.PRO, feature) ? 'a paid plan' : 'the Plus plan';
}
