import { Prisma } from '@prisma/client';

/**
 * Pure builders for the financial statements: report columns, account trees
 * with group totals, and the cash-flow section each account belongs to.
 */

const ZERO = new Prisma.Decimal(0);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type Periodicity = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
export const PERIODICITIES: Periodicity[] = ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'];
export const MAX_COLUMNS = 24;

export type ReportColumn = { label: string; from: string; to: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86_400_000);
const label = (d: Date) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const longDate = (d: Date) => `${d.getUTCDate()} ${label(d)}`;

/**
 * Splits [from, to] into report columns. Quarters and half-years follow the
 * fiscal year (a quarter starts in fiscal month 1, 4, 7 or 10); YEARLY is one
 * column for the whole range. The first and last columns may be partial.
 */
export function periodColumns(from: Date, to: Date, periodicity: Periodicity, fiscalYearStartMonth: number): ReportColumn[] {
  if (periodicity === 'YEARLY') return [{ label: `${longDate(from)} – ${longDate(to)}`, from: iso(from), to: iso(to) }];
  const step = periodicity === 'MONTHLY' ? 1 : periodicity === 'QUARTERLY' ? 3 : 6;
  const columns: ReportColumn[] = [];
  let start = from;
  while (start <= to) {
    // The next period boundary: the first month after start whose fiscal month index is a multiple of step.
    let y = start.getUTCFullYear();
    let m = start.getUTCMonth() + 1;
    for (;;) {
      if (m > 11) {
        m = 0;
        y += 1;
      }
      const fiscalIndex = (m - (fiscalYearStartMonth - 1) + 12) % 12;
      if (fiscalIndex % step === 0) break;
      m += 1;
    }
    const boundary = utc(y, m, 1);
    const end = addDays(boundary, -1) < to ? addDays(boundary, -1) : to;
    const name = step === 1 ? label(start) : start.getUTCMonth() === end.getUTCMonth() ? label(start) : `${MONTHS[start.getUTCMonth()]}–${label(end)}`;
    columns.push({ label: name, from: iso(start), to: iso(end) });
    if (columns.length > MAX_COLUMNS) break;
    start = boundary;
  }
  return columns;
}

export type ChartAccount = {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  rootType: string;
  accountType: string | null;
  isGroup: boolean;
  templateKey: string | null;
};

/** Chart order: by account code, with numbers read as numbers ("999" before "1000"). */
export const byAccountCode = (a: Pick<ChartAccount, 'code'>, b: Pick<ChartAccount, 'code'>) => a.code.localeCompare(b.code, undefined, { numeric: true });

export type StatementRow = { accountId: string; code: string; name: string; depth: number; isGroup: boolean; amounts: string[] };
export type StatementSection = { rows: StatementRow[]; total: string[] };

/**
 * One statement section (e.g. Income): the chart under the given root type as a
 * depth-first list, each group carrying the sum of its accounts, and every row
 * that is zero in all columns left out. `amountOf(accountId, column)` gives a
 * postable account's amount, already signed the way the section reads.
 */
export function statementSection(
  accounts: ChartAccount[],
  rootType: string,
  columns: number,
  amountOf: (accountId: string, column: number) => Prisma.Decimal,
): StatementSection {
  const inRoot = accounts.filter((a) => a.rootType === rootType);
  const children = new Map<string | null, ChartAccount[]>();
  const ids = new Set(inRoot.map((a) => a.id));
  for (const account of inRoot) {
    const parent = account.parentId && ids.has(account.parentId) ? account.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(account);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort(byAccountCode);

  const rows: StatementRow[] = [];
  const visit = (account: ChartAccount, depth: number): Prisma.Decimal[] => {
    const index = rows.length;
    rows.push({ accountId: account.id, code: account.code, name: account.name, depth, isGroup: account.isGroup, amounts: [] });
    let sums = Array.from({ length: columns }, (_, c) => (account.isGroup ? ZERO : amountOf(account.id, c)));
    for (const child of children.get(account.id) ?? []) {
      const childSums = visit(child, depth + 1);
      sums = sums.map((s, c) => s.add(childSums[c]));
    }
    // Leave a row out only when it and everything under it is zero; a group whose
    // accounts cancel out (e.g. stock against Temporary Opening) still shows them.
    const keptChildren = rows.length > index + 1;
    if (!keptChildren && sums.every((s) => s.eq(0))) rows.splice(index, 1);
    else rows[index].amounts = sums.map((s) => s.toFixed(2));
    return sums;
  };
  let total = Array.from({ length: columns }, () => ZERO);
  for (const root of children.get(null) ?? []) {
    const sums = visit(root, 0);
    total = total.map((t, c) => t.add(sums[c]));
  }
  return { rows, total: total.map((t) => t.toFixed(2)) };
}

export type CashFlowSection = 'cash' | 'operating' | 'investing' | 'financing';

const INVESTING_TYPES = new Set(['FIXED_ASSET', 'CAPITAL_WORK_IN_PROGRESS', 'ASSET_RECEIVED_NOT_BILLED']);
const INVESTING_KEYS = new Set(['long_term_investments']);
const FINANCING_KEYS = new Set(['secured_loans', 'unsecured_loans']);

/** The section an account's own type, root or template key puts it in, if any. */
function directSection(account: ChartAccount): CashFlowSection | null {
  if (account.accountType === 'CASH' || account.accountType === 'BANK') return 'cash';
  if (account.rootType === 'INCOME' || account.rootType === 'EXPENSE') return 'operating';
  if (account.accountType && INVESTING_TYPES.has(account.accountType)) return 'investing';
  if (account.rootType === 'EQUITY') return 'financing';
  if (account.templateKey && INVESTING_KEYS.has(account.templateKey)) return 'investing';
  if (account.templateKey && FINANCING_KEYS.has(account.templateKey)) return 'financing';
  if (account.templateKey) return 'operating';
  return null;
}

/**
 * The cash-flow section of every postable account. Cash and bank accounts
 * (overdrafts included) are the cash being explained; fixed assets and
 * investments are investing; equity and loans are financing; everything else,
 * including accumulated depreciation (a non-cash charge added back), is
 * operating. An account the company added itself takes the section of the
 * accounts it sits beside in the chart, or of the nearest group above that has
 * any; failing that, operating.
 */
export function cashFlowSections(accounts: ChartAccount[]): Map<string, CashFlowSection> {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const childrenOf = new Map<string, ChartAccount[]>();
  for (const account of accounts) {
    if (!account.parentId) continue;
    const list = childrenOf.get(account.parentId) ?? [];
    list.push(account);
    childrenOf.set(account.parentId, list);
  }
  const groupSection = (groupId: string | null, seen = new Set<string>()): CashFlowSection => {
    if (!groupId || seen.has(groupId)) return 'operating';
    seen.add(groupId);
    for (const sibling of childrenOf.get(groupId) ?? []) {
      const section = directSection(sibling);
      if (section && section !== 'cash') return section;
    }
    const group = byId.get(groupId);
    return groupSection(group?.parentId ?? null, seen);
  };
  const out = new Map<string, CashFlowSection>();
  for (const account of accounts) {
    if (account.isGroup) continue;
    out.set(account.id, directSection(account) ?? groupSection(account.parentId));
  }
  return out;
}
