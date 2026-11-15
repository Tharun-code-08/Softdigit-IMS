import { Prisma } from '@prisma/client';

const ZERO = new Prisma.Decimal(0);
const DAY_MS = 24 * 60 * 60 * 1000;

/** An income or expense account's total for the year, per shop and cost center. */
export type YearBalance = { accountId: string; shopId: string | null; costCenterId: string | null; debit: Prisma.Decimal.Value; credit: Prisma.Decimal.Value };
export type ClosingLine = { accountId: string; shopId: string | null; costCenterId: string | null; debit: Prisma.Decimal; credit: Prisma.Decimal };

/**
 * The year-end closing voucher's lines: each income and expense balance turned to nothing (by shop and cost center),
 * and the difference, the year's profit or loss, to the closing account (equity, no shop). `netProfit` is positive
 * for a profit. No lines when there is nothing to close.
 */
export function closingLines(balances: YearBalance[], closingAccountId: string): { lines: ClosingLine[]; netProfit: Prisma.Decimal } {
  let net = ZERO;
  const lines: ClosingLine[] = [];
  for (const b of balances) {
    const balance = new Prisma.Decimal(b.debit).sub(new Prisma.Decimal(b.credit));
    if (balance.isZero()) continue;
    net = net.add(balance);
    const where = { accountId: b.accountId, shopId: b.shopId, costCenterId: b.costCenterId };
    lines.push(balance.gt(0) ? { ...where, debit: ZERO, credit: balance } : { ...where, debit: balance.neg(), credit: ZERO });
  }
  if (!net.isZero()) {
    const equity = { accountId: closingAccountId, shopId: null, costCenterId: null };
    // A profit (credit balances outweigh debits) is credited to the closing account; a loss is debited.
    lines.push(net.gt(0) ? { ...equity, debit: net, credit: ZERO } : { ...equity, debit: ZERO, credit: net.neg() });
  }
  return { lines, netProfit: net.neg() };
}

/** How long before a fiscal year ends the next one is created, so postings in it never lack a period. */
export const NEXT_YEAR_LEAD_DAYS = 60;

/** Whether the year after the latest should exist by now: once within the lead days of the latest one's end, or past it. */
export function nextFiscalYearDue(latestEnd: Date, today: Date, leadDays = NEXT_YEAR_LEAD_DAYS): boolean {
  return latestEnd.getTime() - today.getTime() <= leadDays * DAY_MS;
}
