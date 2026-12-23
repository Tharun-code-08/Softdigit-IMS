import { Prisma } from '@prisma/client';
import type { CostCenterMap } from './budget-rules';

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The ledger lines a budget's cost center covers (CostCenterMap.scope), as a SQL condition on gl_entries `e`. */
export function scopeFilter(scope: ReturnType<CostCenterMap['scope']>): Prisma.Sql {
  const parts: Prisma.Sql[] = [];
  if (scope.costCenterIds.length) parts.push(Prisma.sql`e.cost_center_id = ANY(${scope.costCenterIds}::uuid[])`);
  if (scope.shopIds.length) parts.push(Prisma.sql`(e.cost_center_id IS NULL AND e.shop_id = ANY(${scope.shopIds}::uuid[]))`);
  if (scope.unassigned) {
    parts.push(
      scope.mappedShopIds.length
        ? Prisma.sql`(e.cost_center_id IS NULL AND (e.shop_id IS NULL OR NOT (e.shop_id = ANY(${scope.mappedShopIds}::uuid[]))))`
        : Prisma.sql`e.cost_center_id IS NULL`,
    );
  }
  return parts.length ? Prisma.sql`(${Prisma.join(parts, ' OR ')})` : Prisma.sql`false`;
}

/**
 * Actual expense (debits less credits) per account and calendar month ('YYYY-MM-01') within a date range, over the
 * lines a cost center covers, and only those carrying `dimensionValueId` when given (slice 10.1c). Year-end closing
 * vouchers (and their reversals) are left out, as in the profit and loss; `excludeVoucherId` leaves out a voucher
 * being checked, whose own amounts the caller adds.
 */
type ActualsInput = {
  companyId: string;
  accountIds: string[];
  scope: ReturnType<CostCenterMap['scope']>;
  from: Date;
  to: Date;
  excludeVoucherId?: string | null;
  dimensionValueId?: string | null;
};
type Actuals = Map<string, Map<string, Prisma.Decimal>>;


/** Most budgets read by one statement; more are read in chunks, so the SQL stays a sensible size. */
const ACTUALS_CHUNK = 50;

/** The actuals above for each budget, in the order given: one query per ACTUALS_CHUNK budgets. */
export async function monthlyActualsOf(db: Pick<Prisma.TransactionClient, '$queryRaw'>, inputs: ActualsInput[]): Promise<Actuals[]> {
  const out: Actuals[] = inputs.map(() => new Map());
  const wanted = inputs.flatMap((input, index) => (input.accountIds.length ? [{ input, index }] : []));
  for (let i = 0; i < wanted.length; i += ACTUALS_CHUNK) {
    const selects = wanted.slice(i, i + ACTUALS_CHUNK).map(({ input, index }) => actualsSql(input, index));
    const rows = await db.$queryRaw<{ idx: number; account_id: string; month: Date; amount: Prisma.Decimal }[]>(Prisma.join(selects, ' UNION ALL '));
    for (const row of rows) {
      const actuals = out[row.idx];
      const months = actuals.get(row.account_id) ?? new Map<string, Prisma.Decimal>();
      months.set(iso(new Date(row.month)), new Prisma.Decimal(row.amount));
      actuals.set(row.account_id, months);
    }
  }
  return out;
}

function actualsSql(input: ActualsInput, index: number): Prisma.Sql {
  const exclude = input.excludeVoucherId ? Prisma.sql`AND e.voucher_id <> ${input.excludeVoucherId}::uuid` : Prisma.empty;
  const tagged = input.dimensionValueId
    ? Prisma.sql`AND EXISTS (SELECT 1 FROM gl_entry_dimensions d WHERE d.gl_entry_id = e.id AND d.value_id = ${input.dimensionValueId}::uuid)`
    : Prisma.empty;
  return Prisma.sql`
    SELECT ${index}::int AS idx, e.account_id, date_trunc('month', e.posting_date)::date AS month, sum(e.debit - e.credit) AS amount
    FROM gl_entries e
    JOIN gl_vouchers v ON v.id = e.voucher_id
    WHERE e.company_id = ${input.companyId}::uuid
      AND e.account_id = ANY(${input.accountIds}::uuid[])
      AND e.posting_date BETWEEN ${iso(input.from)}::date AND ${iso(input.to)}::date
      AND v.voucher_type <> 'PERIOD_CLOSING'
      ${exclude}
      ${tagged}
      AND ${scopeFilter(input.scope)}
    GROUP BY e.account_id, date_trunc('month', e.posting_date)::date`;
}

/** The month key ('YYYY-MM-01') of a period or date. */
export const monthKey = (d: Date) => `${iso(d).slice(0, 7)}-01`;
