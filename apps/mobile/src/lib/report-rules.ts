/**
 * Accounting reports on the phone: ageing, profit and loss and the balance
 * sheet, from the server's report routes. The phone shows the server's figures; it only arranges
 * them. Pure rules, tested in report-rules.test.ts.
 */
export type AgingSide = 'RECEIVABLE' | 'PAYABLE';
export type AgingRow = { partyId: string; partyName: string; buckets: string[]; total: string; unallocated: string; net: string };
export type AgingReport = { side: AgingSide; asOf: string; columns: string[]; rows: AgingRow[]; totals: { buckets: string[]; total: string; unallocated: string; net: string } };

export type StatementRow = { accountId: string; code: string; name: string; depth: number; isGroup: boolean; amounts: string[] };
export type StatementSection = { rows: StatementRow[]; total: string[] };
export type ProfitAndLoss = { from: string; to: string; income: StatementSection; expense: StatementSection; netProfit: string[] };
export type BalanceSheet = {
  from: string;
  to: string;
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  provisionalProfit: string[];
  totalLiabilitiesAndEquity: string[];
  difference: string[];
};

const section = (raw: unknown): StatementSection => {
  const s = (raw ?? {}) as Partial<StatementSection>;
  return { rows: Array.isArray(s.rows) ? s.rows : [], total: Array.isArray(s.total) ? s.total : ['0.00'] };
};
/**
 * How a report's columns combine into one figure. The phone asks for one period, but a range that
 * spans two financial years comes back as two columns: flows (profit and loss) add up, positions
 * (balance sheet) are the last column's.
 */
export type Combine = 'sum' | 'last';
export function combine(values: unknown, how: Combine = 'sum'): string {
  if (!Array.isArray(values) || !values.length) return '0.00';
  if (how === 'last') return String(values[values.length - 1]);
  return values.reduce((t: number, v) => t + Number(v), 0).toFixed(2);
}

export function toAging(raw: unknown): AgingReport {
  const o = (raw ?? {}) as Partial<AgingReport>;
  return {
    side: o.side === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE',
    asOf: o.asOf ?? '',
    columns: Array.isArray(o.columns) ? o.columns : [],
    rows: Array.isArray(o.rows) ? o.rows : [],
    totals: o.totals ?? { buckets: [], total: '0.00', unallocated: '0.00', net: '0.00' },
  };
}

export function toProfitAndLoss(raw: unknown): ProfitAndLoss {
  const o = (raw ?? {}) as Partial<ProfitAndLoss>;
  return { from: o.from ?? '', to: o.to ?? '', income: section(o.income), expense: section(o.expense), netProfit: Array.isArray(o.netProfit) ? o.netProfit : ['0.00'] };
}

export function toBalanceSheet(raw: unknown): BalanceSheet {
  const o = (raw ?? {}) as Partial<BalanceSheet>;
  return {
    from: o.from ?? '',
    to: o.to ?? '',
    asset: section(o.asset),
    liability: section(o.liability),
    equity: section(o.equity),
    provisionalProfit: Array.isArray(o.provisionalProfit) ? o.provisionalProfit : ['0.00'],
    totalLiabilitiesAndEquity: Array.isArray(o.totalLiabilitiesAndEquity) ? o.totalLiabilitiesAndEquity : ['0.00'],
    difference: Array.isArray(o.difference) ? o.difference : ['0.00'],
  };
}

export type TreeNode = { row: StatementRow; amount: string; children: TreeNode[] };

/**
 * The server lists accounts in order with their depth. This rebuilds the tree so the phone can show
 * the top groups and open each to its accounts, whose own ledger is on the website. Rows that are
 * zero, and groups with nothing under them, are left out.
 */
export function buildTree(rows: StatementRow[], how: Combine = 'sum'): TreeNode[] {
  const roots: TreeNode[] = [];
  const stack: TreeNode[] = [];
  for (const row of rows) {
    const node: TreeNode = { row, amount: combine(row.amounts, how), children: [] };
    while (stack.length && stack[stack.length - 1].row.depth >= row.depth) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    stack.push(node);
  }
  const prune = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((n) => ({ ...n, children: prune(n.children) }))
      .filter((n) => (n.row.isGroup ? n.children.length > 0 || !isZero(n.amount) : !isZero(n.amount)));
  return prune(roots);
}

export function isZero(amount: string | number | null | undefined): boolean {
  return Math.abs(Number(amount ?? 0)) < 0.005;
}

/** The balance sheet agrees when assets equal liabilities, equity and this year's profit. */
export function isBalanced(sheet: Pick<BalanceSheet, 'difference'>): boolean {
  return isZero(combine(sheet.difference, 'last'));
}

/** Tapping a party in the ageing opens their page. */
export function agingPartyRoute(side: AgingSide, partyId: string): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(partyId)) return null;
  return side === 'RECEIVABLE' ? `/customers/${partyId}` : `/suppliers/${partyId}`;
}

/** The latest age group that one customer or supplier has money in, or null when nothing of theirs is late. */
export const oldestBucket = (columns: readonly string[], buckets: readonly string[]): string | null =>
  columns.filter((column, index) => column !== 'Not due' && !isZero(buckets[index])).at(-1) ?? null;

/** Age-group names the server sends ("Not due", "1–30", "Over 120") read as days. */
export function bucketLabel(column: string): string {
  if (/^Over \d+$/.test(column)) return `${column} days`;
  if (/^\d+[–-]\d+$/.test(column)) return `${column.replace('-', '–')} days`;
  return column;
}

export function reportUrl(kind: 'profit-and-loss' | 'balance-sheet', range: { from: string; to: string }): string {
  return `/accounting/reports/${kind}?from=${range.from}&to=${range.to}&periodicity=YEARLY`;
}
