import {
  formatCount,
  perMonthLine,
  yearlyLine,
  type Catalogue,
  type CatalogueLimits,
  type CataloguePlan,
} from '@/lib/plan-catalogue';
import { PLAN_CATALOG } from '@/lib/plans';

/**
 * The comparison and support tables of the pricing section, as data: one row per thing, one cell per plan. A cell is
 * a line of text or a list of lines. Built from the catalogue (2027 plans) or from PLAN_CATALOG (today's plans), so a
 * table can only say what the plans say.
 */

export type TableCell = string | string[];
export type TableRow = { label: string; cells: TableCell[] };
export type PlanTable = { caption: string; columns: string[]; rows: TableRow[] };

const limit = (value: number | null) => (value == null ? 'As agreed' : formatCount(value));

const LIMIT_ROWS: { label: string; key: keyof CatalogueLimits }[] = [
  { label: 'Users', key: 'maxUsers' },
  { label: 'Shops', key: 'maxWarehouses' },
  { label: 'Products', key: 'maxSkus' },
  { label: 'Integrations', key: 'maxIntegrations' },
];

function priceCell(plan: CataloguePlan, trialDays: number): TableCell {
  if (plan.yearlyPaise == null) return `Free for ${trialDays} days`;
  return [perMonthLine(plan) ?? '', yearlyLine(plan) ?? ''].filter(Boolean);
}

/** The 2027 plans side by side: price, limits, and what is and is not included. */
export function catalogueComparison(catalogue: Catalogue): PlanTable {
  const plans = catalogue.plans;
  return {
    caption: 'Compare plans',
    columns: plans.map((plan) => plan.name),
    rows: [
      { label: 'Price', cells: plans.map((plan) => priceCell(plan, catalogue.trialDays)) },
      ...LIMIT_ROWS.map(({ label, key }) => ({ label, cells: plans.map((plan) => limit(plan.limits[key])) })),
      { label: 'Included', cells: plans.map((plan) => plan.included) },
      { label: 'Not included', cells: plans.map((plan) => (plan.notIncluded.length ? plan.notIncluded : '—')) },
    ],
  };
}

/** The support promises of each paid plan, from the catalogue. */
export function catalogueSupportTable(catalogue: Catalogue): PlanTable | null {
  const plans = catalogue.plans.filter((plan) => plan.support);
  if (plans.length === 0) return null;
  const cell = (pick: (s: NonNullable<CataloguePlan['support']>) => string) => plans.map((plan) => pick(plan.support!));
  return {
    caption: 'Support by plan',
    columns: plans.map((plan) => plan.name),
    rows: [
      { label: 'When', cells: cell((s) => s.hours) },
      { label: 'First reply', cells: cell((s) => s.firstReply) },
      { label: 'Setup', cells: cell((s) => s.setup) },
      { label: 'Training', cells: cell((s) => s.training) },
      { label: 'Data migration', cells: cell((s) => s.dataMigration) },
    ],
  };
}

/** A line of today's plan list the pages must not show: "Priority support" is a promise nothing defines (see the go-live checklist). */
export const isUnsafeLegacyLine = (label: string) => /priority support/i.test(label);

/** Today's plans side by side, from PLAN_CATALOG. */
export function legacyComparison(): PlanTable {
  const plans = [PLAN_CATALOG.trial, PLAN_CATALOG.pro, PLAN_CATALOG.plus];
  const lines = (plan: (typeof plans)[number], included: boolean) =>
    plan.features.filter((f) => f.included === included && !isUnsafeLegacyLine(f.label)).map((f) => f.label);
  return {
    caption: 'Compare plans',
    columns: plans.map((plan) => plan.name),
    rows: [
      {
        label: 'Price',
        cells: [
          'Free',
          [`₹${PLAN_CATALOG.pro.monthlyDisplay} a month`, 'Less when paid yearly'],
          [`₹${PLAN_CATALOG.plus.monthlyDisplay} a month`, 'Less when paid yearly'],
        ],
      },
      { label: 'Included', cells: plans.map((plan) => lines(plan, true)) },
      { label: 'Not included', cells: plans.map((plan) => (lines(plan, false).length ? lines(plan, false) : '—')) },
    ],
  };
}
