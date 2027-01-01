/**
 * Accounting home on the phone (mobile roadmap 2.1, M2): the server's finance overview
 * (`GET /finance/overview`). Each part is null when the person may not see it (module off, no
 * `accounting:read`, books not active, shop scope). Pure rules, tested in accounting-home.test.ts.
 */
export type OverdueItem = { id: string; number: string; partyName: string; dueDate: string; daysOverdue: number; open: string };
export type Side = {
  open: string;
  openCount: number;
  overdue: string;
  overdueCount: number;
  dueIn7Days: string;
  dueIn7DaysCount: number;
  settledThisMonth: string | null;
  mostOverdue: OverdueItem[];
};
export type Books = { cashAndBank: string; incomeMonthToDate: string; expenseMonthToDate: string; profitMonthToDate: string };
/** `stockValue`: what the goods in the shops cost; for who may see reports. Not from an older server. */
export type FinanceOverview = { asOf: string; receivables: Side | null; payables: Side | null; books: Books | null; stockValue: string | null };

export function toOverview(raw: unknown): FinanceOverview {
  const o = (raw ?? {}) as Partial<FinanceOverview>;
  return { asOf: typeof o.asOf === 'string' ? o.asOf : '', receivables: o.receivables ?? null, payables: o.payables ?? null, books: o.books ?? null, stockValue: typeof o.stockValue === 'string' ? o.stockValue : null };
}

/** "3 bills" / "1 bill". */
export function countText(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "12 days late" / "1 day late" / "due today". */
export function lateText(days: number): string {
  if (days <= 0) return 'due today';
  return `${days} day${days === 1 ? '' : 's'} late`;
}

export function isNegative(amount: string | null | undefined): boolean {
  return Number(amount) < 0;
}

/**
 * Where a tile goes. Approved choice 3: "To pay" shows its totals but opens nothing until supplier
 * bills are on the phone (2.4). "To receive" and its overdue rows open the customer bills.
 */
/** "To receive" opens customer bills; "To pay", supplier bills (mobile 2.4). */
export function tileRoute(tile: 'receive' | 'pay'): string | null {
  return tile === 'receive' ? '/accounting/bills' : '/accounting/bills?side=supplier';
}

export function overdueRoute(side: 'receive' | 'pay', item: Pick<OverdueItem, 'id'>): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(item.id)) return null;
  return side === 'receive' ? `/invoices/${item.id}` : `/supplier-bills/${item.id}`;
}

/**
 * The "set up your books" note: only when the books card is empty although Accounting is on and
 * this person runs the workspace (owners and admins can act on it; others just don't see the card).
 */
export function showBooksSetupNote(books: Books | null, accountingUsable: boolean, role: string | null | undefined): boolean {
  return !books && accountingUsable && (role === 'OWNER' || role === 'ADMIN');
}

/** Nothing to show at all: every part is off for this person. */
export function isEmpty(o: FinanceOverview): boolean {
  return !o.receivables && !o.payables && !o.books && o.stockValue === null;
}
