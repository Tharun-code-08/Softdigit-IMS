import { Prisma } from '@prisma/client';
import type { AccountTotals } from '../reports/gl-balances.service';
import type { ChartAccount } from '../reports/statement-builders';

const ZERO = new Prisma.Decimal(0);

/** One company of a group with its chart (accounting roadmap 2, slice 10.2a). */
export type GroupCompanyChart = { companyId: string; code: string; name: string; accounts: ChartAccount[] };

/** A company's account with no account of the parent's to join, shown on its own row. */
export type UnmatchedAccount = { companyId: string; companyCode: string; accountId: string; code: string; name: string };

export type GroupChart = {
  /** The parent's chart, plus a row of their own for each company's account that has no match in it. */
  accounts: ChartAccount[];
  /** Per company: its account id to the group chart's account id. */
  accountMap: Map<string, Map<string, string>>;
  /** The group chart's accounts that are one company's own unmatched account, by group chart id. */
  unmatched: Map<string, UnmatchedAccount>;
};

/**
 * The chart a group's reports read: the parent company's chart, and each other company's accounts joined to it. An
 * account joins the parent's account with the same chart template key (every chart starts from the same template),
 * else the same code; either way only an account of the same kind (root type, and group or not). An account matching
 * nothing keeps a row of its own, named with its company, under the group chart's place for its parent group.
 */
export function buildGroupChart(parent: GroupCompanyChart, others: GroupCompanyChart[]): GroupChart {
  const accounts: ChartAccount[] = [...parent.accounts];
  const accountMap = new Map<string, Map<string, string>>([[parent.companyId, new Map(parent.accounts.map((a) => [a.id, a.id]))]]);
  const unmatched = new Map<string, UnmatchedAccount>();
  const byKey = new Map(parent.accounts.filter((a) => a.templateKey).map((a) => [a.templateKey!, a]));
  const byCode = new Map(parent.accounts.map((a) => [a.code, a]));
  const sameKind = (a: ChartAccount, b: ChartAccount) => a.rootType === b.rootType && a.isGroup === b.isGroup;

  for (const company of others) {
    const map = new Map<string, string>();
    const own: ChartAccount[] = [];
    for (const account of company.accounts) {
      const byTemplate = account.templateKey ? byKey.get(account.templateKey) : undefined;
      const match = byTemplate && sameKind(byTemplate, account) ? byTemplate : byCode.get(account.code);
      if (match && sameKind(match, account)) {
        map.set(account.id, match.id);
      } else {
        const id = `${company.companyId}:${account.id}`;
        map.set(account.id, id);
        own.push(account);
      }
    }
    // An unmatched account sits under wherever its parent group landed in the group chart.
    for (const account of own) {
      const id = map.get(account.id)!;
      accounts.push({ ...account, id, name: `${account.name} (${company.code})`, parentId: account.parentId ? (map.get(account.parentId) ?? null) : null });
      if (!account.isGroup) unmatched.set(id, { companyId: company.companyId, companyCode: company.code, accountId: account.id, code: account.code, name: account.name });
    }
    accountMap.set(company.companyId, map);
  }
  return { accounts, accountMap, unmatched };
}

/** One company's account totals keyed by the group chart's account ids (accounts joined into one are added up). */
export function toGroupTotals(totals: Map<string, AccountTotals>, accountMap: Map<string, string>): Map<string, AccountTotals> {
  const out = new Map<string, AccountTotals>();
  for (const [accountId, t] of totals) {
    const id = accountMap.get(accountId);
    if (!id) continue;
    const sum = out.get(id);
    out.set(id, sum ? { debit: sum.debit.add(t.debit), credit: sum.credit.add(t.credit) } : t);
  }
  return out;
}

/** Several companies' totals (already keyed by the group chart) added up. */
export function addTotals(maps: Map<string, AccountTotals>[]): Map<string, AccountTotals> {
  const out = new Map<string, AccountTotals>();
  for (const map of maps) {
    for (const [id, t] of map) {
      const sum = out.get(id) ?? { debit: ZERO, credit: ZERO };
      out.set(id, { debit: sum.debit.add(t.debit), credit: sum.credit.add(t.credit) });
    }
  }
  return out;
}

/** Account totals of `later` less `earlier`, per account. */
export function subtractTotals(later: Map<string, AccountTotals>, earlier: Map<string, AccountTotals>): Map<string, AccountTotals> {
  const out = new Map(later);
  for (const [id, e] of earlier) {
    const l = out.get(id) ?? { debit: ZERO, credit: ZERO };
    out.set(id, { debit: l.debit.sub(e.debit), credit: l.credit.sub(e.credit) });
  }
  return out;
}

/** "CO-B Beta Traders, CO-C Gamma" for a message naming companies. */
export function companyList(companies: { code: string; name: string }[]): string {
  return companies.map((c) => `${c.code} ${c.name}`).join(', ');
}
