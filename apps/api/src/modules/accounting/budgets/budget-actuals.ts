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
export async function monthlyActuals(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    companyId: string;
    accountIds: string[];
    scope: ReturnType<CostCenterMap['scope']>;
    from: Date;
    to: Date;
    excludeVoucherId?: string | null;
    dimensionValueId?: string | null;
  },
): Promise<Map<string, Map<string, Prisma.Decimal>>> {
  const out = new Map<string, Map<string, Prisma.Decimal>>();
  if (!input.accountIds.length) return out;
  const exclude = input.excludeVoucherId ? Prisma.sql`AND e.voucher_id <> ${input.excludeVoucherId}::uuid` : Prisma.empty;
  const tagged = input.dimensionValueId
    ? Prisma.sql`AND EXISTS (SELECT 1 FROM gl_entry_dimensions d WHERE d.gl_entry_id = e.id AND d.value_id = ${input.dimensionValueId}::uuid)`
    : Prisma.empty;
  const rows = await db.$queryRaw<{ account_id: string; month: Date; amount: Prisma.Decimal }[]>(Prisma.sql`
    SELECT e.account_id, date_trunc('month', e.posting_date)::date AS month, sum(e.debit - e.credit) AS amount
    FROM gl_entries e
    JOIN gl_vouchers v ON v.id = e.voucher_id
    WHERE e.company_id = ${input.companyId}::uuid
      AND e.account_id = ANY(${input.accountIds}::uuid[])
      AND e.posting_date BETWEEN ${iso(input.from)}::date AND ${iso(input.to)}::date
      AND v.voucher_type <> 'PERIOD_CLOSING'
      ${exclude}
      ${tagged}
      AND ${scopeFilter(input.scope)}
    GROUP BY 1, 2`);
  for (const row of rows) {
    const months = out.get(row.account_id) ?? new Map<string, Prisma.Decimal>();
    months.set(iso(new Date(row.month)), new Prisma.Decimal(row.amount));
    out.set(row.account_id, months);
  }
  return out;
}

/** The month key ('YYYY-MM-01') of a period or date. */
export const monthKey = (d: Date) => `${iso(d).slice(0, 7)}-01`;
