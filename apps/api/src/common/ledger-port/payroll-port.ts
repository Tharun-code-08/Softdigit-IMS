import type { Prisma } from '@prisma/client';

/**
 * What the new payroll tells the books, and what it asks of them.
 *
 * Payroll says what an amount is ("pay of this part", "PF that is owed") and never which account is debited: Accounting maps it
 * (`modules/accounting/posting/payroll-voucher-lines.ts`) and provides `PAYROLL_PORT`. Every writing method runs inside the
 * transaction of the caller and never catches: what the books refuse is not saved in payroll either.
 *
 * No text that goes into the books holds a name, an employee number, or whose run it is.
 */
export const PAYROLL_PORT = Symbol('PAYROLL_PORT');

type Money = Prisma.Decimal;
type Db = Prisma.TransactionClient;

/** The kinds of lines that have an account, in the order in which people read them. */
export const PAYROLL_LINES = [
  'SALARIES', 'EXTRA_TIME', 'HOLIDAY_WORK', 'ARREARS_BY_HAND', 'LEAVE_PAID_OUT', 'NOTICE_PAY', 'GRATUITY', 'EMPLOYER_PF', 'EMPLOYER_ESI', 'EMPLOYER_WELFARE_FUND', 'DUES_CHARGES',
  'NET_SALARY', 'PF', 'ESI', 'PROFESSIONAL_TAX', 'WELFARE_FUND', 'INCOME_TAX', 'OTHER_DEDUCTIONS', 'ADVANCES',
] as const;
export type PayrollLine = (typeof PAYROLL_LINES)[number];
export const LINE_NAMES: Record<PayrollLine, string> = {
  SALARIES: 'Salaries and wages', EXTRA_TIME: 'Extra time', HOLIDAY_WORK: 'Work on a holiday', ARREARS_BY_HAND: 'Arrears typed by hand', LEAVE_PAID_OUT: 'Leave paid out',
  NOTICE_PAY: 'Notice pay', GRATUITY: 'Gratuity', EMPLOYER_PF: 'Employer PF and charges', EMPLOYER_ESI: 'Employer ESI', EMPLOYER_WELFARE_FUND: 'Employer welfare fund', DUES_CHARGES: 'Interest and fees on dues',
  NET_SALARY: 'Net Salary Payable', PF: 'PF Payable', ESI: 'ESI Payable', PROFESSIONAL_TAX: 'Professional Tax Payable', WELFARE_FUND: 'Welfare Fund Payable',
  INCOME_TAX: 'Income Tax on Salary Payable', OTHER_DEDUCTIONS: 'Other Salary Deductions Payable', ADVANCES: 'Employee Advances',
};

/** `partId`: a pay part, which can have an account of its own. */
export type Amount = { line: PayrollLine; partId: string | null; shopId: string; amount: Money };
/** What the company pays on top, with the row of what it costs. */
export const COMPANY_COST = { PF: 'EMPLOYER_PF', ESI: 'EMPLOYER_ESI', WELFARE_FUND: 'EMPLOYER_WELFARE_FUND' } as const satisfies Partial<Record<PayrollLine, PayrollLine>>;
export type SalaryAmount =
  | (Amount & { of: 'EARNING' | 'DEDUCTION' | 'NET' })
  | (Amount & { of: 'COMPANY'; line: keyof typeof COMPANY_COST });

/** What HR has chosen. A line that is not there, and a part whose account is null, has its start account. */
export type Chosen = { lines: Partial<Record<PayrollLine, string>>; parts: Record<string, { name: string; type: 'EARNING' | 'DEDUCTION'; accountId: string | null }> };
/** The row whose account an amount takes: a PayrollLine, or the id of a part. A part that is not there any more goes with its line. */
export const rowOf = ({ line, partId }: Pick<Amount, 'line' | 'partId'>, parts: Chosen['parts']): PayrollLine | string => (partId && Object.hasOwn(parts, partId) ? partId : line);

/** An approved run. `month`: 'January 2027'. `entryNo`: how often its entry was turned round before. */
export type RunApprovedFact = { companyId: string; userId: string; runId: string; entryNo: number; day: Date; month: string; amounts: SalaryAmount[]; chosen: Chosen };
export type MoneySource = 'PAYROLL_PAYMENT' | 'PAYROLL_ADVANCE' | 'PAYROLL_DUES' | 'PAYROLL_DUES_CHARGE';
/** Money that left (`out`) or came back. `accountId`, `shopId`: the bank or cash account, and the shop where its one line stands. */
export type MoneyMove = {
  companyId: string; userId: string; source: MoneySource; id: string; out: boolean; day: Date; accountId: string; shopId: string; reference: string; text: string; amounts: Amount[];
};

/** What the entry for the PF of a month has to be, on EMPLOYER_PF and PF. Without `amounts` none stands. `day`: of the entry, and `today` when that month is closed in the books. */
export type Settled = Omit<MoneyMove, 'out' | 'accountId' | 'shopId'> & { today: Date; chosen: Chosen };

export type RowGroup = 'COST' | 'OWED' | 'DEDUCTION' | 'ADVANCE';
export type BooksAccount = { id: string; name: string };
/** `account`: null when none can take an entry. Its id is null while the account can still be made. `isStart`: nobody has chosen another one. */
export type AccountRow = { row: PayrollLine | string; name: string; group: RowGroup; account: { id: string | null; name: string } | null; isStart: boolean; canPost: boolean };
export type MoneyAccounts = { accounts: (BooksAccount & { kind: 'BANK' | 'CASH' })[]; suggested: Partial<Record<'BANK' | 'UPI' | 'CHEQUE' | 'CASH', string>> };
export type BooksProblem = { code: 'NO_ACCOUNT'; names: string[] } | { code: 'PERIOD_CLOSED'; day: Date; period: string | null; state: 'LOCKED' | 'CLOSED' | 'NONE' };

export interface PayrollPort {
  /** Null while the books are not active. */
  books(db: Db, companyId: string): Promise<{ startsOn: Date } | null>;
  /** Makes the accounts for payroll that the chart does not have yet. Without a chart, or when none is missing, nothing. */
  makeAccounts(tx: Db, companyId: string, userId: string): Promise<void>;
  accountRows(db: Db, companyId: string, chosen: Chosen): Promise<{ rows: AccountRow[]; choices: Record<RowGroup, BooksAccount[]> }>;
  moneyAccounts(db: Db, companyId: string): Promise<MoneyAccounts>;
  /** The account that a stored one is now: one that was merged is the one that took its place. */
  accountNow(db: Db, companyId: string, id: string): Promise<BooksAccount>;
  /** What stops an entry on this day with these rows, the month first. */
  problems(db: Db, ask: { companyId: string; day: Date; rows: (PayrollLine | string)[]; chosen: Chosen }): Promise<BooksProblem[]>;
  /** False: every amount was 0, so there is no entry. */
  onRunApproved(tx: Db, fact: RunApprovedFact): Promise<boolean>;
  onRunSentBack(tx: Db, ask: { companyId: string; userId: string; runId: string }): Promise<void>;
  onMoneyMoved(tx: Db, moves: MoneyMove[], chosen: Chosen): Promise<void>;
  /** Whether an entry stands for this money. */
  hasMoneyEntry(db: Db, ask: { companyId: string; source: MoneySource; id: string }): Promise<boolean>;
  /**
   * Makes the entry for the PF of a month what it has to be: one that says something else is turned round, on its own day or today, and a new one is
   * made. An entry without a bank or cash account, so the amounts are 0 together. Answers what stops it, and then nothing was written.
   */
  onSettled(tx: Db, ask: Settled): Promise<BooksProblem[]>;
  onMoneyUndone(tx: Db, ask: { companyId: string; userId: string; source: MoneySource; id: string; day: Date }): Promise<void>;
}
