import { Prisma } from '@prisma/client';
import type { AccountTotals } from '../reports/gl-balances.service';

const ZERO = new Prisma.Decimal(0);

/**
 * What one company's lines with group companies come to (accounting roadmap 2, slice 10.2b): per group chart account,
 * the totals to take out, and per other company of the group the net amount (a balance's debit side positive; for
 * profit and loss, income less expense).
 */
export type CompanyRemovals = { byAccount: Map<string, AccountTotals>; byCounterparty: Map<string, Prisma.Decimal> };

export const NO_REMOVALS: CompanyRemovals = { byAccount: new Map(), byCounterparty: new Map() };

/** One pair of companies: what each shows of the other, the second's sign turned so the two should agree. */
export type MatchRow = {
  a: { companyId: string; code: string; name: string };
  b: { companyId: string; code: string; name: string };
  aShows: string;
  bShows: string;
  difference: string;
};

/** Totals with both sides turned: added to a company's totals, they take the amounts out. */
export function negateTotals(totals: Map<string, AccountTotals>): Map<string, AccountTotals> {
  return new Map([...totals].map(([id, t]) => [id, { debit: t.debit.neg(), credit: t.credit.neg() }]));
}

/** The net debit balance of all the totals: zero when what was taken out matched across the companies. */
export function netBalance(totals: Map<string, AccountTotals>): Prisma.Decimal {
  let net = ZERO;
  for (const t of totals.values()) net = net.add(t.debit).sub(t.credit);
  return net;
}

/**
 * Every pair of companies that has a link either way, in the order of `companies`: what the first shows of the
 * second, and what the second shows of the first with its sign turned (a receivable of 1,000 in one is a payable of
 * 1,000 in the other). A difference is what the two books do not agree on: something one recorded and the other not
 * yet, or recorded differently.
 */
export function matchPairs(
  companies: { companyId: string; code: string; name: string }[],
  removals: Map<string, CompanyRemovals>,
  linked: Set<string>,
): MatchRow[] {
  const rows: MatchRow[] = [];
  for (let i = 0; i < companies.length; i++) {
    for (let j = i + 1; j < companies.length; j++) {
      const a = companies[i];
      const b = companies[j];
      if (!linked.has(pairKey(a.companyId, b.companyId))) continue;
      const aShows = removals.get(a.companyId)?.byCounterparty.get(b.companyId) ?? ZERO;
      const bShows = (removals.get(b.companyId)?.byCounterparty.get(a.companyId) ?? ZERO).neg();
      rows.push({
        a: { companyId: a.companyId, code: a.code, name: a.name },
        b: { companyId: b.companyId, code: b.code, name: b.name },
        aShows: aShows.toFixed(2),
        bShows: bShows.toFixed(2),
        difference: aShows.sub(bShows).toFixed(2),
      });
    }
  }
  return rows;
}

/** The same key for a pair of companies whichever way round. */
export function pairKey(x: string, y: string): string {
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}
