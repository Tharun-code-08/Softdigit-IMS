import { SubscriptionPlan } from '@prisma/client';
import {
  LEGACY_TRIAL_DAYS,
  NEW_TRIAL_DAYS,
  PLAN_LIMITS,
  PLAN_NAMES_2027,
  PLAN_NAMES_LEGACY,
  PLAN_PRICING,
  PLAN_PRICING_2027,
  TRIAL_DOCUMENT_CAPS,
  type PlanLimits,
} from './plan-config';

/**
 * What the plans are called, cost, limit and promise, in one place. The pricing pages, the signed-in plan screens, the
 * admin pickers and the phone app all show this; the landing page keeps a generated copy of the 2027 half (see
 * scripts/generate-plan-catalogue.ts) and a test fails when the copy and this file disagree. What is enforced lives in
 * plan-config.ts: this file reads its numbers from there, so a limit cannot be changed in only one of them.
 */

export type CatalogueVersion = 'legacy' | '2027';

export type CataloguePlan = {
  /** The id the API and database use: TRIAL, PRO (Starter) or PLUS (Growth). */
  id: SubscriptionPlan;
  name: string;
  badge: string | null;
  /** Yearly price before GST, in paise; null when the plan is free. */
  yearlyPaise: number | null;
  /** Monthly price before GST, in paise, for the version that sells monthly; null otherwise. */
  monthlyPaise: number | null;
  /** The monthly equivalent of the yearly price, in rupees, shown beside "billed annually". Null when not shown. */
  perMonthRupees: number | null;
  limits: PlanLimits;
  /** What the plan includes, in the words the pages use. */
  included: string[];
  /** What it leaves out, shown dimmed on the comparison. */
  notIncluded: string[];
  /** Setup and support promises; null on the legacy catalogue, which made none. */
  support: { setup: string; training: string; hours: string; firstReply: string; dataMigration: string } | null;
};

export type Catalogue = {
  version: CatalogueVersion;
  trialDays: number;
  /** Billing options: yearly only under the 2027 rules. */
  billing: ('monthly' | 'yearly')[];
  /** GST added on top of the price, in percent; 0 when none is charged. */
  gstPercent: number;
  plans: CataloguePlan[];
  enterprise: { name: string; summary: string; included: string[] };
};

export const SUPPORT_HOURS = 'Monday to Saturday, 10 am to 7 pm, by email and WhatsApp';

const TRIAL_CAP_TEXT = `Up to ${TRIAL_DOCUMENT_CAPS.invoices.limit} invoices, bills, payments, sales orders and purchase orders, and ${TRIAL_DOCUMENT_CAPS.journal_entries.limit} journal entries`;

const n = (value: number | null) => (value === null ? 'Unlimited' : value.toLocaleString('en-IN'));

function limitLine(plan: SubscriptionPlan): string {
  const l = PLAN_LIMITS[plan];
  const shops = l.maxWarehouses === 1 ? '1 shop' : `${n(l.maxWarehouses)} shops`;
  const users = l.maxUsers === 1 ? '1 user' : `${n(l.maxUsers)} users`;
  return `${users}, ${shops}, ${n(l.maxSkus)} products`;
}

function plans2027(): CataloguePlan[] {
  const trial = PLAN_LIMITS.TRIAL;
  return [
    {
      id: SubscriptionPlan.TRIAL,
      name: PLAN_NAMES_2027.TRIAL,
      badge: `${NEW_TRIAL_DAYS} days free`,
      yearlyPaise: null,
      monthlyPaise: null,
      perMonthRupees: null,
      limits: trial,
      included: [
        `${NEW_TRIAL_DAYS} days, no card needed`,
        `${limitLine(SubscriptionPlan.TRIAL)}, ${trial.maxIntegrations} integration`,
        'Everything in Starter, except the workspace email address and documents on WhatsApp',
        TRIAL_CAP_TEXT,
        'Export your data at any time',
      ],
      notIncluded: ['Dispatch, advanced accounting, API and audit logs'],
      support: null,
    },
    {
      id: SubscriptionPlan.PRO,
      name: PLAN_NAMES_2027.PRO,
      badge: 'For one business, one team',
      yearlyPaise: PLAN_PRICING_2027.pro.yearlyPaise,
      monthlyPaise: null,
      perMonthRupees: PLAN_PRICING_2027.pro.displayPerMonth,
      limits: PLAN_LIMITS.PRO,
      included: [
        limitLine(SubscriptionPlan.PRO),
        `${PLAN_LIMITS.PRO.maxIntegrations} integration and manual backups`,
        'Stock, purchasing, sales, invoicing and accounting',
        'Counter billing (POS), e-way bills, GSTR-2B, bank reconciliation and TDS',
        'Supplier contracts and portal, price lists, customer groups, serial numbers',
        'Report downloads and data export',
        'Your own email address on our domain and documents on WhatsApp from your own number',
      ],
      notIncluded: ['Dispatch, advanced accounting, API and audit logs', 'Scheduled backups'],
      support: {
        setup: 'Setup guidance included',
        training: '1 remote training session',
        hours: SUPPORT_HOURS,
        firstReply: 'First reply within 1 working day',
        dataMigration: 'Data migration as a paid service',
      },
    },
    {
      id: SubscriptionPlan.PLUS,
      name: PLAN_NAMES_2027.PLUS,
      badge: 'Most complete',
      yearlyPaise: PLAN_PRICING_2027.plus.yearlyPaise,
      monthlyPaise: null,
      perMonthRupees: PLAN_PRICING_2027.plus.displayPerMonth,
      limits: PLAN_LIMITS.PLUS,
      included: [
        limitLine(SubscriptionPlan.PLUS),
        `${PLAN_LIMITS.PLUS.maxIntegrations} integrations`,
        'Everything in Starter',
        'Dispatch: pick lists and delivery notes',
        'Budgets, fixed assets, multi-currency and e-invoicing',
        'Enterprise reports, form studio and extensions',
        'Scheduled and Google Drive backups',
        'API keys and webhooks, audit logs and role-based access',
      ],
      notIncluded: [],
      support: {
        setup: 'Setup guidance included',
        training: '2 remote training sessions',
        hours: SUPPORT_HOURS,
        firstReply: 'First reply within 4 working hours',
        dataMigration: 'Data migration as a paid service',
      },
    },
  ];
}

function plansLegacy(): CataloguePlan[] {
  const legacyPlan = (id: SubscriptionPlan, key: 'pro' | 'plus' | null): CataloguePlan => ({
    id,
    name: PLAN_NAMES_LEGACY[id],
    badge: null,
    yearlyPaise: key ? PLAN_PRICING[key].yearly.paiseTotal : null,
    monthlyPaise: key ? PLAN_PRICING[key].monthly.paise : null,
    perMonthRupees: key ? PLAN_PRICING[key].yearly.displayPerMonth : null,
    limits: legacyLimits(id),
    included: [],
    notIncluded: [],
    support: null,
  });
  return [legacyPlan(SubscriptionPlan.TRIAL, null), legacyPlan(SubscriptionPlan.PRO, 'pro'), legacyPlan(SubscriptionPlan.PLUS, 'plus')];
}

/** The limits before the 2027 plans, for the legacy catalogue only; nothing enforces these any more. */
function legacyLimits(id: SubscriptionPlan): PlanLimits {
  if (id === SubscriptionPlan.PRO) return { maxUsers: 3, maxWarehouses: 2, maxSkus: 2_000, maxIntegrations: 1 };
  if (id === SubscriptionPlan.PLUS) return { maxUsers: 5, maxWarehouses: 5, maxSkus: 5_000, maxIntegrations: 3 };
  return { maxUsers: 1, maxWarehouses: 1, maxSkus: 100, maxIntegrations: 0 };
}

const ENTERPRISE = {
  name: 'Enterprise',
  summary: 'Your own users, shops and SKUs, and a yearly price agreed with you.',
  included: [
    'Custom users, shops and SKUs',
    'Dedicated onboarding',
    'Training and data migration, quoted',
    'A written reply-time agreement',
    'Custom integrations, scoped and quoted',
  ],
} as const;

export function buildCatalogue(version: CatalogueVersion, options: { gstPercent: number }): Catalogue {
  const is2027 = version === '2027';
  return {
    version,
    trialDays: is2027 ? NEW_TRIAL_DAYS : LEGACY_TRIAL_DAYS,
    billing: is2027 ? ['yearly'] : ['monthly', 'yearly'],
    gstPercent: is2027 ? options.gstPercent : 0,
    plans: is2027 ? plans2027() : plansLegacy(),
    enterprise: { name: ENTERPRISE.name, summary: ENTERPRISE.summary, included: [...ENTERPRISE.included] },
  };
}

/** The pieces of the 2027 catalogue the landing page ships with its code (everything but the GST that is actually charged). */
export function staticCatalogue2027(): Catalogue {
  return buildCatalogue('2027', { gstPercent: 18 });
}

