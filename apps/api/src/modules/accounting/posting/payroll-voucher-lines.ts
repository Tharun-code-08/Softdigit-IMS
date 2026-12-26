import { InternalServerErrorException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  type AccountRow, type Amount, type BooksAccount, type Chosen, COMPANY_COST, LINE_NAMES, type MoneyMove, PAYROLL_LINES, type PayrollLine, type RowGroup, type SalaryAmount,
} from '../../../common/ledger-port/payroll-port';
import type { ChartAccount } from '../chart/payroll-accounts';
import { isRequiredAccountKey } from '../core/required-accounts';
import { netLines, type VoucherLine } from './document-voucher.service';

/** Which accounts the amounts of payroll go to, and on which side. No database here. */

/** By template key. A line without one takes the account of SALARIES. */
export const START_KEY: Partial<Record<PayrollLine, string>> = {
  SALARIES: 'salaries', EMPLOYER_PF: 'employer_pf', EMPLOYER_ESI: 'employer_esi', EMPLOYER_WELFARE_FUND: 'employer_lwf', DUES_CHARGES: 'tax_interest_fees', NET_SALARY: 'salary_payable', PF: 'pf_payable', ESI: 'esi_payable',
  PROFESSIONAL_TAX: 'pt_payable', WELFARE_FUND: 'lwf_payable', INCOME_TAX: 'salary_tds_payable', OTHER_DEDUCTIONS: 'salary_other_payable', ADVANCES: 'employee_advances',
};
const GROUP_OF: Record<PayrollLine, Exclude<RowGroup, 'DEDUCTION'>> = {
  SALARIES: 'COST', EXTRA_TIME: 'COST', HOLIDAY_WORK: 'COST', ARREARS_BY_HAND: 'COST', LEAVE_PAID_OUT: 'COST', NOTICE_PAY: 'COST', GRATUITY: 'COST',
  EMPLOYER_PF: 'COST', EMPLOYER_ESI: 'COST', EMPLOYER_WELFARE_FUND: 'COST', DUES_CHARGES: 'COST',
  NET_SALARY: 'OWED', PF: 'OWED', ESI: 'OWED', PROFESSIONAL_TAX: 'OWED', WELFARE_FUND: 'OWED', INCOME_TAX: 'OWED', OTHER_DEDUCTIONS: 'OWED', ADVANCES: 'ADVANCE',
};
export const isCost = (line: PayrollLine): boolean => GROUP_OF[line] === 'COST';
const isLine = (row: string): row is PayrollLine => (PAYROLL_LINES as readonly string[]).includes(row);
/** A part of the pay costs. One that is taken off can be owed to somebody, lower a cost, or pay something back. */
const PART = { EARNING: { group: 'COST', line: 'SALARIES' }, DEDUCTION: { group: 'DEDUCTION', line: 'OTHER_DEDUCTIONS' } } as const;

type Kind = Pick<ChartAccount, 'rootType' | 'accountType'>;
const HOLDS: Record<RowGroup, (kind: Kind) => boolean> = {
  COST: ({ rootType, accountType }) => rootType === 'EXPENSE' && (accountType === 'EXPENSE_ACCOUNT' || accountType === null),
  OWED: ({ rootType, accountType }) => rootType === 'LIABILITY' && accountType === null,
  ADVANCE: ({ rootType, accountType }) => rootType === 'ASSET' && accountType === null,
  DEDUCTION: (kind) => HOLDS.COST(kind) || HOLDS.OWED(kind) || HOLDS.ADVANCE(kind) || (kind.rootType === 'INCOME' && (kind.accountType === 'INCOME_ACCOUNT' || kind.accountType === null)),
};
/** Whether an account can take the entries of such a row. Those that other documents post to by themselves cannot. `currency`: that of the books. */
export function mayHold(group: RowGroup, account: ChartAccount, currency: string): boolean {
  const { isGroup, isActive, isFrozen, mergedIntoId, templateKey } = account;
  return !isGroup && isActive && !isFrozen && !mergedIntoId && (account.currency === null || account.currency === currency) && !isRequiredAccountKey(templateKey) && HOLDS[group](account);
}

/** Where an account went by merging, however often; the account itself when it did not. */
function lastOf(byId: ReadonlyMap<string | null, ChartAccount>, account: ChartAccount | undefined): ChartAccount | undefined {
  const seen = new Set<ChartAccount>();
  let last = account;
  while (last?.mergedIntoId && !seen.has(last)) {
    seen.add(last);
    last = byId.get(last.mergedIntoId);
  }
  return last;
}
/** The same by id. */
export function mergedInto(accounts: readonly ChartAccount[], id: string): string {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  return lastOf(byId, byId.get(id))?.id ?? id;
}

type Resolve = (row: PayrollLine | string) => ChartAccount | null;

/** The account of each row, or null when there is none or it takes no entry. One that was chosen never gives way to the start account. */
export function resolveAccounts(accounts: readonly ChartAccount[], chosen: Chosen, currency: string): Resolve {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const byKey = new Map(accounts.map((account) => [account.templateKey, account]));
  /** Merging in Accounting does not know what HR has chosen. */
  const merged = (account: ChartAccount | undefined) => lastOf(byId, account);
  const usable = (account: ChartAccount | undefined, group: RowGroup) => { const last = merged(account); return last && mayHold(group, last, currency) ? last : null; };
  const ofLine = (line: PayrollLine): ChartAccount | null => {
    const choice = chosen.lines[line];
    if (choice) return usable(byId.get(choice), GROUP_OF[line]);
    const key = START_KEY[line];
    return key ? usable(byKey.get(key), GROUP_OF[line]) : ofLine('SALARIES');
  };
  return (row) => {
    if (isLine(row)) return ofLine(row);
    if (!Object.hasOwn(chosen.parts, row)) return null;
    const { type, accountId } = chosen.parts[row];
    const { group, line } = PART[type];
    if (!accountId) return ofLine(line);
    const account = usable(byId.get(accountId), group);
    return account && group === 'DEDUCTION' && owedElsewhere(ofLine).has(account.id) ? null : account;
  };
}

/** What stands on these is paid by payments and dues, so a deduction for something else must not be mixed in. */
const owedElsewhere = (ofLine: (line: PayrollLine) => ChartAccount | null) => new Set<string | null>(PAYROLL_LINES.filter((line) => GROUP_OF[line] === 'OWED' && line !== 'OTHER_DEDUCTIONS').flatMap((line) => ofLine(line)?.id ?? []));

const nameOf = ({ code, name }: Pick<ChartAccount, 'code' | 'name'>) => `${code} ${name}`;

/** The rows in the order in which people read them, and what each group can choose from. `toMake`: accounts that are made before the first entry. */
export function rowsAndChoices(chart: readonly (ChartAccount & { id: string })[], toMake: readonly ChartAccount[], chosen: Chosen, currency: string): { rows: AccountRow[]; choices: Record<RowGroup, BooksAccount[]> } {
  const accountOf = resolveAccounts([...chart, ...toMake], chosen, currency);
  const rowFor = (row: string, name: string, group: RowGroup, choice: string | null | undefined): AccountRow => {
    const account = accountOf(row);
    return { row, name, group, account: account && { id: account.id, name: nameOf(account) }, isStart: !choice, canPost: account !== null };
  };
  const taken = owedElsewhere(accountOf);
  const choicesOf = (group: RowGroup) => chart.filter((account) => mayHold(group, account, currency) && !(group === 'DEDUCTION' && taken.has(account.id))).map((account) => ({ id: account.id, name: nameOf(account) }));
  return {
    rows: [
      ...PAYROLL_LINES.map((line) => rowFor(line, LINE_NAMES[line], GROUP_OF[line], chosen.lines[line])),
      ...Object.entries(chosen.parts).map(([id, { name, type, accountId }]) => rowFor(id, name, PART[type].group, accountId)),
    ],
    choices: { COST: choicesOf('COST'), OWED: choicesOf('OWED'), DEDUCTION: choicesOf('DEDUCTION'), ADVANCE: choicesOf('ADVANCE') },
  };
}

type AccountOf = (row: Pick<Amount, 'line' | 'partId'>) => string;

/** Added up by account and shop. Both sides are the same to the paisa, or nothing is posted. */
function balanced(lines: VoucherLine[]): VoucherLine[] {
  const netted = netLines(lines);
  const rest = netted.reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));
  if (!rest.isZero()) throw new InternalServerErrorException('This entry of payroll does not add up');
  return netted;
}

/** The entry of an approved run. An amount below zero changes the side by itself. No lines when every amount is 0. */
export const runLines = (amounts: readonly SalaryAmount[], accountOf: AccountOf): VoucherLine[] =>
  balanced(amounts.flatMap((one): VoucherLine[] => {
    const { shopId, amount } = one;
    if (one.of === 'COMPANY') return [{ accountId: accountOf({ line: COMPANY_COST[one.line], partId: null }), shopId, amount }, { accountId: accountOf(one), shopId, amount: amount.negated() }];
    return [{ accountId: accountOf(one), shopId, amount: one.of === 'EARNING' ? amount : amount.negated() }];
  }));

/** Money that left or came back. The bank or cash account has one line, so that it can be found on the bank statement. */
export function moneyLines({ out, accountId, shopId, amounts }: Pick<MoneyMove, 'out' | 'accountId' | 'shopId' | 'amounts'>, accountOf: AccountOf): VoucherLine[] {
  const total = amounts.reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));
  const side = (amount: Prisma.Decimal) => (out ? amount : amount.negated());
  return balanced([...amounts.map((one) => ({ accountId: accountOf(one), shopId: one.shopId, amount: side(one.amount) })), { accountId, shopId, amount: side(total).negated() }]);
}
