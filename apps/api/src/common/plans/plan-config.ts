import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';

export type PlanId = 'trial' | 'pro' | 'plus';
export type BillingInterval = 'monthly' | 'yearly';

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.round(value);
}

/** Trial length before and after the 2027 pricing switch. */
export const LEGACY_TRIAL_DAYS = 7;
export const NEW_TRIAL_DAYS = 15;

/**
 * Trial access duration in days (env: TRIAL_DAYS wins; otherwise 15 under the 2027 pricing rules and 7 before them).
 * A workspace that already has a trial keeps the length it was given; this is for the ones that start now.
 */
export function getTrialDays(newPricing = false): number {
  return parsePositiveInt(process.env.TRIAL_DAYS, newPricing ? NEW_TRIAL_DAYS : LEGACY_TRIAL_DAYS);
}

/** Nurture email horizon — may exceed trial access (env: TRIAL_NURTURE_DAYS, default 90). */
export function getTrialNurtureDays(): number {
  return parsePositiveInt(process.env.TRIAL_NURTURE_DAYS, 90);
}

/** @deprecated Use getTrialDays() for env-aware trial length. */
export const TRIAL_DAYS = getTrialDays();

/**
 * Per-plan quotas; null would be unlimited, but every plan has a cap. Seats are the
 * company's active members, warehouses are its shops, SKUs are active product-plant rows,
 * and maxIntegrations counts integration connections (#240), on top of
 * MAX_CONNECTIONS_PER_COMPANY, the abuse guard. A cap only refuses new additions: a
 * company already over it keeps what it has.
 */
export type PlanLimits = { maxUsers: number | null; maxWarehouses: number | null; maxSkus: number | null; maxIntegrations: number | null };

export const PLAN_LIMITS: Readonly<Record<SubscriptionPlan, PlanLimits>> = {
  // 2027 plans (Trial, Starter = PRO, Growth = PLUS). Every number is higher than before, so these ship without the pricing switch.
  TRIAL: { maxUsers: 2, maxWarehouses: 1, maxSkus: 500, maxIntegrations: 1 },
  PRO: { maxUsers: 3, maxWarehouses: 3, maxSkus: 10_000, maxIntegrations: 1 },
  PLUS: { maxUsers: 6, maxWarehouses: 10, maxSkus: 50_000, maxIntegrations: 3 },
};

/**
 * A person's monthly AI allowance by plan, in US cents, used when their workspace has no allowance of its own (a platform
 * admin can still set one per workspace, and Enterprise does). One allowance covers the web assistant, the phone app and
 * WhatsApp together, and the person sees a share and a reset date, never money. A photo or PDF read costs far more than a
 * typed question (roughly 10 to 15 US cents against under one), so the numbers are sized in photo reads.
 * AI_ALLOWANCE_CENTS_TRIAL / _PRO / _PLUS override a plan's figure without a deploy.
 */
export const AI_ALLOWANCE_CENTS: Readonly<Record<SubscriptionPlan, number>> = { TRIAL: 100, PRO: 500, PLUS: 1000 };

export function planAllowanceCents(plan: SubscriptionPlan, env: Record<string, string | number | undefined> = process.env): number {
  // Validated config hands numbers, the raw environment strings.
  const raw = env[`AI_ALLOWANCE_CENTS_${plan}`];
  return parsePositiveInt(raw === undefined ? undefined : String(raw), AI_ALLOWANCE_CENTS[plan]);
}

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
  TRIAL: { maxFileBytes: 2 * 1024 * 1024, maxRowsPerImport: 500, maxImportsPerMonth: 10, maxConcurrentImports: 1, domains: ALL_IMPORT_DOMAINS, templates: true },
  PRO: { maxFileBytes: 10 * 1024 * 1024, maxRowsPerImport: 5_000, maxImportsPerMonth: 100, maxConcurrentImports: 3, domains: ALL_IMPORT_DOMAINS, templates: true },
  PLUS: { maxFileBytes: 25 * 1024 * 1024, maxRowsPerImport: 20_000, maxImportsPerMonth: 500, maxConcurrentImports: 5, domains: ALL_IMPORT_DOMAINS, templates: true },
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

/**
 * The 2027 prices, before GST: yearly only. The monthly figure is for comparison on the page and is never charged.
 * Used when the new-pricing switch is on for the workspace; PLAN_PRICING stays as it was for everything else.
 */
export const PLAN_PRICING_2027 = {
  pro: { yearlyPaise: 30_000 * 100, displayPerMonth: 2_500 },
  plus: { yearlyPaise: 60_000 * 100, displayPerMonth: 5_000 },
} as const;

/** The yearly price before GST under the 2027 rules. */
export function yearlyAmountPaise2027(plan: Exclude<PlanId, 'trial'>): number {
  return PLAN_PRICING_2027[plan].yearlyPaise;
}

/** Customer-facing plan names. The database and API keep the ids TRIAL, PRO and PLUS. */
export const PLAN_NAMES_LEGACY: Readonly<Record<SubscriptionPlan, string>> = { TRIAL: 'Trial', PRO: 'Pro', PLUS: 'Plus' };
export const PLAN_NAMES_2027: Readonly<Record<SubscriptionPlan, string>> = { TRIAL: 'Trial', PRO: 'Starter', PLUS: 'Growth' };
export function planDisplayName(plan: SubscriptionPlan, newPricing: boolean): string {
  return (newPricing ? PLAN_NAMES_2027 : PLAN_NAMES_LEGACY)[plan];
}

export function orderAmountPaise(plan: Exclude<PlanId, 'trial'>, interval: BillingInterval): number {
  const pricing = PLAN_PRICING[plan][interval];
  return 'paiseTotal' in pricing ? pricing.paiseTotal : pricing.paise;
}

/**
 * What a plan cost before the 2027 prices, for invoicing a legacy paid plan that has no payment record. The new prices
 * will replace PLAN_PRICING; this keeps pointing at the old table.
 */
export function legacyOrderAmountPaise(plan: Exclude<PlanId, 'trial'>, interval: BillingInterval): number {
  return orderAmountPaise(plan, interval);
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

/** The length of a workspace's own trial, from the dates it was given; the default length when it has no dates. */
export function trialLengthDays(company: { trialStartsAt: Date | null; trialEndsAt: Date | null }, newPricing = false): number {
  if (company.trialStartsAt && company.trialEndsAt) {
    const days = Math.round((company.trialEndsAt.getTime() - company.trialStartsAt.getTime()) / 86_400_000);
    if (days >= 1) return days;
  }
  return getTrialDays(newPricing);
}

export function trialEndDate(from = new Date(), newPricing = false): Date {
  const end = new Date(from);
  end.setDate(end.getDate() + getTrialDays(newPricing));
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
  | 'accounting'
  | 'pricing'
  | 'customer_groups'
  | 'serials'
  | 'dispatch'
  | 'eway_bills'
  | 'pos'
  | 'accounting_standard'
  | 'accounting_advanced'
  | 'gst_returns'
  | 'einvoicing'
  | 'enterprise_reports'
  | 'customization'
  | 'backup_automation'
  | 'report_export'
  | 'workspace_mail'
  | 'whatsapp_documents';

/**
 * What each plan includes. supplier_portal and vendor_portal are one feature: the
 * portal suppliers quote through. api covers tenant API keys and outbound webhooks.
 *
 * Accounting (2026-12-12): Starter (PRO) and Growth (PLUS) have all of it (accounting,
 * accounting_standard, accounting_advanced). A trial sees the Accounting app but cannot use it.
 *
 * Starter adds contracts, the supplier portal, integrations, backups, the point of sale, e-way bills,
 * price lists, customer groups and serial numbers.
 * Growth adds dispatch (delivery notes), e-invoicing, API access, audit logs and RBAC.
 */
/**
 * Closed on a trial: the workspace address on our mail domain (spam risk from free accounts), sending
 * documents from a WhatsApp Business number (a paid-plan decision, 2026-12-05) and accounting
 * (2026-12-12). GST returns and bills of entry (gst_returns) belong to Compliance and stay open.
 * report_export: downloading reports and lists (CSV, Excel, PDF reports) is open in the trial;
 * documents such as invoice PDFs are on every plan.
 */
const TRIAL_CLOSED: ReadonlySet<PlanFeature> = new Set(['workspace_mail', 'whatsapp_documents', 'accounting', 'accounting_standard', 'accounting_advanced']);

/**
 * Plus only: dispatch, e-invoicing, API, audit, enterprise reports, customization (form studio and managing
 * extensions) and backup automation (scheduled backups and Google Drive; Pro backs up by hand).
 */
const PLUS_ONLY: ReadonlySet<PlanFeature> = new Set(['api', 'audit_rbac', 'dispatch', 'einvoicing', 'enterprise_reports', 'customization', 'backup_automation']);

export function planAllowsFeature(plan: SubscriptionPlan, feature: PlanFeature): boolean {
  if (plan === SubscriptionPlan.PLUS) return true;
  if (plan === SubscriptionPlan.PRO) return !PLUS_ONLY.has(feature);
  return !PLUS_ONLY.has(feature) && !TRIAL_CLOSED.has(feature);
}

/**
 * Whether the subscription currently gives access to what its plan includes: active, a trial
 * that has not run out, and a paid period that has not ended more than the grace days ago
 * (SUBSCRIPTION_GRACE_DAYS, default 3).
 */
export function isSubscriptionEntitled(
  company: { subscriptionPlan: SubscriptionPlan; subscriptionStatus: SubscriptionStatus; trialEndsAt: Date | null; subscriptionEndsAt: Date | null },
  now = Date.now(),
): boolean {
  const isTrial = company.subscriptionPlan === SubscriptionPlan.TRIAL;
  const trialEnds = company.trialEndsAt?.getTime() ?? null;
  const isTrialExpired = isTrial && (company.subscriptionStatus === SubscriptionStatus.EXPIRED || (trialEnds != null && trialEnds < now));
  const graceDays = Number(process.env.SUBSCRIPTION_GRACE_DAYS ?? 3);
  const graceMs = (Number.isFinite(graceDays) && graceDays >= 0 ? graceDays : 3) * 86400000;
  return (
    company.subscriptionStatus === SubscriptionStatus.ACTIVE &&
    !isTrialExpired &&
    (isTrial || !company.subscriptionEndsAt || company.subscriptionEndsAt.getTime() + graceMs >= now)
  );
}

/** The lowest paid plan with `feature`, by its id: for a refusal's `details`. */
export function lowestPaidPlanWith(feature: PlanFeature): 'PRO' | 'PLUS' {
  return planAllowsFeature(SubscriptionPlan.PRO, feature) ? 'PRO' : 'PLUS';
}

/** What a refusal of `feature` asks for: a paid plan, or a higher one when Starter (PRO) does not have it either. Names no plan, so it reads right under both sets of plan names. */
export function planNeededFor(feature: PlanFeature): 'a paid plan' | 'a higher plan' {
  return planAllowsFeature(SubscriptionPlan.PRO, feature) ? 'a paid plan' : 'a higher plan';
}

/**
 * Documents a trial may create, by kind: enough to try the books end to end. Paid plans
 * have no document caps. Counted per company, opening documents and entries made by the
 * opening-balance tools excluded. Enforced by PlanFeatureGuard on routes tagged
 * @TrialDocumentCap.
 */
export const TRIAL_DOCUMENT_CAPS = {
  invoices: { limit: 100, label: 'invoices, counter bills and credit notes' },
  supplier_bills: { limit: 100, label: 'supplier bills' },
  payments: { limit: 100, label: 'payments' },
  sales_orders: { limit: 100, label: 'sales orders' },
  purchase_orders: { limit: 100, label: 'purchase orders' },
  journal_entries: { limit: 50, label: 'journal entries' },
  bank_accounts: { limit: 1, label: 'bank account' },
  fiscal_years: { limit: 1, label: 'fiscal year' },
} as const;

export type TrialDocumentKind = keyof typeof TRIAL_DOCUMENT_CAPS;

/**
 * Active custom fields a module may have, per plan. Plus has the platform's own cap
 * (MAX_CUSTOM_FIELDS_PER_MODULE), which publish and import enforce on every plan.
 */
export const CUSTOM_FIELDS_PER_MODULE: Readonly<Record<SubscriptionPlan, number>> = {
  TRIAL: 5,
  PRO: 20,
  PLUS: 100,
};

/**
 * workspace_mail: a workspace's own address on the platform's mail domain, starting at Pro
 * (a trial connects its own mail server). Every workspace sends in the platform's name, so
 * each has a daily cap on recipients; the day is the Indian calendar day.
 */
/**
 * whatsapp_documents: sending customer documents from the workspace's own WhatsApp Business
 * number (or the default sender when it has none), starting at Pro. Meta bills the account of
 * the number that sends; no cap is applied.
 */
export const WHATSAPP_DOCUMENTS_FEATURE: PlanFeature = 'whatsapp_documents';

export const WORKSPACE_MAIL_DAILY_CAP: Readonly<Record<SubscriptionPlan, number>> = {
  TRIAL: 0,
  PRO: 200,
  PLUS: 500,
};

/**
 * Recipients a workspace may email a day from the platform address ("<Shop> via SoftdigitIMS"),
 * which is what its documents use until it connects its own mail server or claims a Softdigit
 * address. Proposed numbers (mailing plan, PR 1); the day is the Indian calendar day.
 */
export const BUSINESS_RELAY_DAILY_CAP: Readonly<Record<SubscriptionPlan, number>> = {
  TRIAL: 25,
  PRO: 200,
  PLUS: 500,
};
