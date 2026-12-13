import generated from './plan-catalogue.generated.json' with { type: 'json' };
import type { PricingVersion } from './plans';

/**
 * The plans as the API's catalogue describes them (GET /public/plans). Only the lazy pricing, sign-up and billing
 * screens import this file: it carries the checked-in copy of the 2027 catalogue, which the main bundle must not.
 * The ids stay TRIAL, PRO and PLUS; PRO is Starter and PLUS is Growth under the 2027 plans.
 */

export type CataloguePlanId = 'TRIAL' | 'PRO' | 'PLUS';

export type CatalogueLimits = {
  maxUsers: number | null;
  maxWarehouses: number | null;
  maxSkus: number | null;
  maxIntegrations: number | null;
};

export type CatalogueSupport = { setup: string; training: string; hours: string; firstReply: string; dataMigration: string };

export type CatalogueHighlight = { text: string; included: boolean; lead?: boolean };

/** One value each for Trial, Starter and Growth; 'yes' and 'no' are drawn as marks. */
export type CatalogueComparisonRow = { label: string; values: [string, string, string] };

export type CataloguePlan = {
  id: CataloguePlanId;
  name: string;
  badge: string | null;
  /** Yearly price before GST, in paise; null when the plan is free. */
  yearlyPaise: number | null;
  monthlyPaise: number | null;
  /** The monthly equivalent of the yearly price, in rupees, shown beside "billed annually". */
  perMonthRupees: number | null;
  limits: CatalogueLimits;
  included: string[];
  notIncluded: string[];
  tagline: string;
  highlights: CatalogueHighlight[];
  support: CatalogueSupport | null;
};

export type Catalogue = {
  version: PricingVersion;
  trialDays: number;
  billing: ('monthly' | 'yearly')[];
  /** GST added on top of the price, in percent; 0 when none is charged. */
  gstPercent: number;
  plans: CataloguePlan[];
  comparison: CatalogueComparisonRow[];
  enterprise: { name: string; summary: string; included: string[] };
};

export type PublicPlans = {
  defaultVersion: PricingVersion;
  catalogues: Record<PricingVersion, Catalogue>;
};

/** The checked-in copy of the 2027 catalogue: first paint, and the content when the request fails under 2027. */
export const GENERATED_CATALOGUE_2027 = generated as unknown as Catalogue;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object';

function looksLikeCatalogue(value: unknown): value is Catalogue {
  return isRecord(value) && Array.isArray(value.plans) && value.plans.length === 3 && typeof value.trialDays === 'number';
}

/** The reply of GET /public/plans when it has the expected shape, else null (any other reply reads as "legacy"). */
export function parsePublicPlans(value: unknown): PublicPlans | null {
  if (!isRecord(value)) return null;
  const { defaultVersion, catalogues } = value;
  if (defaultVersion !== 'legacy' && defaultVersion !== '2027') return null;
  if (!isRecord(catalogues) || !looksLikeCatalogue(catalogues['2027']) || !looksLikeCatalogue(catalogues.legacy)) return null;
  return { defaultVersion, catalogues: { legacy: catalogues.legacy, '2027': catalogues['2027'] } };
}

export function cataloguePlan(catalogue: Catalogue, id: CataloguePlanId): CataloguePlan {
  return catalogue.plans.find((plan) => plan.id === id) ?? catalogue.plans[0];
}

/** Whole rupees or rupees and paise in the Indian digit grouping: ₹30,000 and ₹12,345.67. */
export function formatRupees(paise: number): string {
  const whole = paise % 100 === 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

/** A number with Indian digit grouping: 10,000. */
export const formatCount = (value: number) => new Intl.NumberFormat('en-IN').format(value);

const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;

/** The limits of a plan as separate lines, for the in-use list and the comparison. */
export function limitLines(limits: CatalogueLimits): string[] {
  const lines: string[] = [];
  if (limits.maxUsers != null) lines.push(plural(limits.maxUsers, 'user', 'users'));
  if (limits.maxWarehouses != null) lines.push(plural(limits.maxWarehouses, 'shop', 'shops'));
  if (limits.maxSkus != null) lines.push(plural(limits.maxSkus, 'product', 'products'));
  if (limits.maxIntegrations != null) lines.push(plural(limits.maxIntegrations, 'integration', 'integrations'));
  return lines;
}

/** The support promises of a plan, in the order the cards show them. */
export function supportLines(support: CatalogueSupport | null): string[] {
  return support ? [support.setup, support.training, support.hours, support.firstReply, support.dataMigration] : [];
}

/** "₹2,500 a month, billed annually" */
export function perMonthLine(plan: CataloguePlan): string | null {
  return plan.perMonthRupees == null ? null : `${formatRupees(plan.perMonthRupees * 100)} a month, billed annually`;
}

/** "₹30,000 a year + GST" */
export function yearlyLine(plan: CataloguePlan): string | null {
  return plan.yearlyPaise == null ? null : `${formatRupees(plan.yearlyPaise)} a year + GST`;
}

/**
 * Why a customer moves up from the trial and between the paid plans, written from the catalogue's own numbers.
 * Same shape as UPGRADE_HIGHLIGHTS (today's plans).
 */
export function upgradeHighlights(catalogue: Catalogue) {
  const trial = cataloguePlan(catalogue, 'TRIAL');
  const starter = cataloguePlan(catalogue, 'PRO');
  const growth = cataloguePlan(catalogue, 'PLUS');
  const list = (plan: CataloguePlan) => limitLines(plan.limits).join(', ');
  return [
    {
      title: `${starter.name}: room for a team`,
      body: `The trial allows ${list(trial)}. ${starter.name} allows ${list(starter)}.`,
      accent: 'emerald',
    },
    {
      title: `${starter.name}: no document caps, your own email and WhatsApp`,
      body: `The trial stops at 100 invoices, bills, payments, sales orders and purchase orders. ${starter.name} removes those caps and adds your own email address on our domain and documents on WhatsApp from your own number.`,
      accent: 'blue',
    },
    {
      title: `${growth.name}: more people and more sites`,
      body: `${growth.name} raises the limits to ${list(growth)}.`,
      accent: 'violet',
    },
    {
      title: `${growth.name}: dispatch, e-invoicing, API and audit`,
      body: `Dispatch with pick lists and delivery notes, e-invoicing, scheduled backups, API keys, outbound webhooks, audit logs and role-based access control are only on ${growth.name}.`,
      accent: 'amber',
    },
  ] as const;
}
