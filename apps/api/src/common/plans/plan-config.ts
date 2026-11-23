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
 * Every plan includes every feature with the same limits: plans differ only in price
 * and billing (Trial is free while it lasts). Quotas per plan; null is unlimited.
 * Integration connections stay under MAX_CONNECTIONS_PER_COMPANY, the abuse guard.
 */
const UNLIMITED = { maxUsers: null as number | null, maxWarehouses: null as number | null, maxSkus: null as number | null, maxIntegrations: null as number | null };

export const PLAN_LIMITS = {
  TRIAL: UNLIMITED,
  PRO: UNLIMITED,
  PLUS: UNLIMITED,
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

/** The same import limits on every plan (the former Plus limits); they protect the server, not a plan tier. */
const IMPORT_LIMITS_ALL_PLANS: ImportLimits = { maxFileBytes: 25 * 1024 * 1024, maxRowsPerImport: 50_000, maxImportsPerMonth: 1_000, maxConcurrentImports: 5, domains: ALL_IMPORT_DOMAINS, templates: true };

export const IMPORT_LIMITS: Record<SubscriptionPlan, ImportLimits> = {
  TRIAL: IMPORT_LIMITS_ALL_PLANS,
  PRO: IMPORT_LIMITS_ALL_PLANS,
  PLUS: IMPORT_LIMITS_ALL_PLANS,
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
 * Every plan includes every feature, so no feature is refused because of the plan.
 * Access still needs an active subscription: an ended trial or an expired paid plan
 * is read-only (SubscriptionService.writeBlockReason / assertActiveSubscription).
 * Kept as a function so the module registry, PlanFeatureGuard and the config
 * services keep one place to ask.
 */
export function planAllowsFeature(_plan: SubscriptionPlan, _feature: PlanFeature): boolean {
  return true;
}

/** What a refusal of `feature` would ask for. With every feature on every plan nothing is refused by plan. */
export function planNeededFor(_feature: PlanFeature): 'a paid plan' {
  return 'a paid plan';
}
