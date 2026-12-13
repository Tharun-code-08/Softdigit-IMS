import { SubscriptionPlan } from '@prisma/client';
import {
  AI_ALLOWANCE_CENTS,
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
  /** One line under the name on the plan card; empty on the legacy catalogue. */
  tagline: string;
  /** The few lines a plan card shows under its limits. `lead` is printed stronger. */
  highlights: CatalogueHighlight[];
  /** Setup and support promises; null on the legacy catalogue, which made none. */
  support: { setup: string; training: string; hours: string; firstReply: string; dataMigration: string } | null;
};

export type CatalogueHighlight = { text: string; included: boolean; lead?: boolean };

/** A row of "Compare everything": one value each for Trial, Starter and Growth. 'yes' and 'no' are drawn as marks. */
export type CatalogueComparisonRow = { label: string; values: [string, string, string] };

export type Catalogue = {
  version: CatalogueVersion;
  trialDays: number;
  /** Billing options: yearly only under the 2027 rules. */
  billing: ('monthly' | 'yearly')[];
  /** GST added on top of the price, in percent; 0 when none is charged. */
  gstPercent: number;
  plans: CataloguePlan[];
  /** Empty on the legacy catalogue. */
  comparison: CatalogueComparisonRow[];
  enterprise: { name: string; summary: string; included: string[] };
};

export const SUPPORT_HOURS = 'Monday to Saturday, 10 am to 7 pm, by email and WhatsApp';

const TRIAL_CAP_TEXT = `Up to ${TRIAL_DOCUMENT_CAPS.invoices.limit} invoices, bills, payments, sales orders and purchase orders`;

const n = (value: number | null) => (value === null ? 'Unlimited' : value.toLocaleString('en-IN'));

/** The monthly AI allowance of one person on a plan, as the pages word it: "$5". */
const aiCredits = (plan: SubscriptionPlan) => `$${(AI_ALLOWANCE_CENTS[plan] / 100).toLocaleString('en-US')}`;
const aiLine = (plan: SubscriptionPlan) => `${aiCredits(plan)} of AI credits per user, every month`;

const yes = (text: string, lead?: boolean): CatalogueHighlight => (lead ? { text, included: true, lead } : { text, included: true });
const no = (text: string): CatalogueHighlight => ({ text, included: false });

function comparison2027(): CatalogueComparisonRow[] {
  const each = (label: string, value: (id: SubscriptionPlan) => string): CatalogueComparisonRow => ({
    label,
    values: [value(SubscriptionPlan.TRIAL), value(SubscriptionPlan.PRO), value(SubscriptionPlan.PLUS)],
  });
  return [
    each('Users', (id) => n(PLAN_LIMITS[id].maxUsers)),
    each('Shops', (id) => n(PLAN_LIMITS[id].maxWarehouses)),
    each('Products', (id) => n(PLAN_LIMITS[id].maxSkus)),
    { label: 'Invoices, bills, payments and orders', values: [`Up to ${TRIAL_DOCUMENT_CAPS.invoices.limit} each`, 'No cap', 'No cap'] },
    each('AI credits per user, every month', aiCredits),
    { label: 'Stock, purchasing, sales and invoicing', values: ['yes', 'yes', 'yes'] },
    { label: 'Counter billing (POS), e-way bills and GSTR-2B', values: ['yes', 'yes', 'yes'] },
    { label: 'Accounting, bank reconciliation, TDS, budgets and multi-currency', values: ['See only', 'yes', 'yes'] },
    { label: 'Supplier contracts and portal, price lists, serial numbers', values: ['yes', 'yes', 'yes'] },
    { label: 'Documents on WhatsApp and your own email address', values: ['no', 'yes', 'yes'] },
    each('Integrations', (id) => n(PLAN_LIMITS[id].maxIntegrations)),
    { label: 'Dispatch: pick lists and delivery notes', values: ['no', 'no', 'yes'] },
    { label: 'E-invoicing', values: ['no', 'no', 'yes'] },
    { label: 'Enterprise reports, form studio and extensions', values: ['no', 'no', 'yes'] },
    { label: 'Backups', values: ['Manual', 'Manual', 'Scheduled and Google Drive'] },
    { label: 'API keys, webhooks and audit logs', values: ['no', 'no', 'yes'] },
    { label: 'Remote training sessions', values: ['no', '1', '2'] },
    { label: 'First reply from support', values: ['No set time', '1 working day', '4 working hours'] },
  ];
}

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
        'Everything in Starter, except accounting, the workspace email address and documents on WhatsApp',
        TRIAL_CAP_TEXT,
        aiLine(SubscriptionPlan.TRIAL),
        'Export your data at any time',
      ],
      notIncluded: ['Accounting (you can see it, not use it)', 'Dispatch, e-invoicing, API and audit logs'],
      tagline: 'See it with your own products',
      highlights: [yes(`Up to ${TRIAL_DOCUMENT_CAPS.invoices.limit} invoices and orders`), no('Accounting: look, not use'), yes('Export your data any time')],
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
        'Stock, purchasing, sales, invoicing and full accounting',
        'Budgets, fixed assets and multi-currency',
        'Counter billing (POS), e-way bills, GSTR-2B, bank reconciliation and TDS',
        'Supplier contracts and portal, price lists, customer groups, serial numbers',
        'Report downloads and data export',
        'Your own email address on our domain and documents on WhatsApp from your own number',
        aiLine(SubscriptionPlan.PRO),
      ],
      notIncluded: ['Dispatch, e-invoicing, API and audit logs', 'Scheduled backups'],
      tagline: 'For one business, one team',
      highlights: [yes('No cap on invoices and orders'), yes('Full accounting and counter billing'), yes('Bills to customers on WhatsApp'), yes(aiLine(SubscriptionPlan.PRO))],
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
        'E-invoicing',
        'Enterprise reports, form studio and extensions',
        'Scheduled and Google Drive backups',
        'API keys and webhooks, and audit logs',
        aiLine(SubscriptionPlan.PLUS),
      ],
      notIncluded: [],
      tagline: 'For several shops and dispatch',
      highlights: [yes('Everything in Starter', true), yes(aiLine(SubscriptionPlan.PLUS)), yes('Dispatch and e-invoicing'), yes('First reply in 4 working hours')],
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
    tagline: '',
    highlights: [],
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
    comparison: is2027 ? comparison2027() : [],
    enterprise: { name: ENTERPRISE.name, summary: ENTERPRISE.summary, included: [...ENTERPRISE.included] },
  };
}

/** The pieces of the 2027 catalogue the landing page ships with its code (everything but the GST that is actually charged). */
export function staticCatalogue2027(): Catalogue {
  return buildCatalogue('2027', { gstPercent: 18 });
}

