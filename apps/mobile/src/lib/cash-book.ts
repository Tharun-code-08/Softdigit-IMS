/**
 * The cash and bank accounts of the company, and what came in and went out. Of the books the phone shows these two kinds of accounts only.
 * Pure, tested in cash-book.test.ts; hooks/use-cash-book reads it.
 */
import type { TrialBalanceAnswer } from '@/contracts/books';
import { rangeText, type DayRange } from '@/lib/day-range';
import { unwrapData } from '@/lib/envelope';
import { humanizeCode } from '@/lib/format';
import type { ListPage } from '@/lib/paged';
import { fieldsOf, figure, words } from '@/lib/report-page';

const paise = (value: unknown): number => Math.round(figure(value) * 100);

/**
 * Money that comes into a cash or bank account is a debit in the books, and money that goes out is a credit. The paper of the bank has it the other way round, so the app
 * says "in" and "out", and only here does one become the other.
 */
const moved = (sides: unknown): { cameIn: number; wentOut: number } => {
  const { debit, credit } = fieldsOf(sides);
  return { cameIn: figure(debit), wentOut: figure(credit) };
};
const balanceOf = (sides: unknown): number => {
  const { cameIn, wentOut } = moved(sides);
  return (paise(cameIn) - paise(wentOut)) / 100;
};

export type CashKind = 'CASH' | 'BANK';
export type CashAccount = { id: string; name: string; kind: CashKind; balance: number; /** Of today. */ cameIn: number; wentOut: number; /** Lines of the bank's statement that no entry was matched with. */ unmatched: number };
export type CashAccounts = { asOf: string; accounts: CashAccount[] };

/** The trial balance of today. An older server leaves out an account that is empty and did not move today. */
export const cashAccounts = ({ to, rows }: TrialBalanceAnswer): CashAccounts => ({
  asOf: to ?? '',
  accounts: (rows ?? []).flatMap(({ accountId, name, accountType, period, closing }) =>
    accountType === 'CASH' || accountType === 'BANK' ? [{ id: accountId, name, kind: accountType, balance: balanceOf(closing), ...moved(period), unmatched: 0 }] : []),
});

export type BankFacts = { accountId: string; name: string; unmatched: number };
/** Of a number that comes along whole only its last four digits are kept. */
export function bankFacts(raw: unknown): BankFacts {
  const { glAccountId, bankName, accountNumber, statement } = fieldsOf(raw);
  const last = words(accountNumber).slice(-4);
  return { accountId: words(glAccountId), name: [words(bankName), last ? `••${last}` : ''].filter(Boolean).join(' '), unmatched: figure(fieldsOf(statement).unreconciled) };
}
/** The accounts under the names of their banks. Without them they have those of the books. */
export const withBanks = (accounts: readonly CashAccount[], banks: readonly BankFacts[] | undefined): CashAccount[] =>
  accounts.map((account) => {
    const bank = banks?.find(({ accountId }) => accountId === account.id);
    return bank ? { ...account, name: bank.name || account.name, unmatched: bank.unmatched } : account;
  });

export const together = (accounts: readonly CashAccount[]): number => accounts.reduce((sum, { balance }) => sum + paise(balance), 0) / 100;

type Money = (value: number) => string;
/** What stands below the name of an account. */
export function accountText({ kind, balance, cameIn, wentOut, unmatched }: CashAccount, money: Money): string {
  const today = cameIn === 0 && wentOut === 0 ? 'Nothing in or out today' : `Today in ${money(cameIn)}, out ${money(wentOut)}`;
  const below = balance < 0 ? (kind === 'BANK' ? 'Overdrawn' : 'Below zero') : null;
  const open = unmatched > 0 ? `${unmatched} ${unmatched === 1 ? 'entry' : 'entries'} not matched with the bank` : null;
  return [below, today, open].filter(Boolean).join(' · ');
}

// The entries of one account

export type Days = { from: string; to: string };
/** Before any books. */
const FIRST_DAY = '2000-01-01';
/** Always both days, as the server takes the whole financial year for what is left out. Today, unless the address says more. `canRange`: an older server is asked for one day at a time. */
export function ledgerDays({ from, to }: DayRange, today: string, canRange: boolean): Days {
  if (!from && !to) return { from: today, to: today };
  const last = to && to < today ? to : today;
  const first = from ?? FIRST_DAY;
  return { from: canRange && first < last ? first : last, to: last };
}
/** As it stands in the window for the days. */
export const daysOf = ({ from, to }: Days): DayRange => (from === FIRST_DAY ? { to } : { from, to });
export const daysText = (days: Days): string => rangeText(daysOf(days)) ?? '';

export type LedgerLine = { id: string; title: string; text: string; date: string; /** Never below zero: `isIn` says which way it went. */ amount: number; isIn: boolean; /** What was in the account then. */ after: number; sourceType: string; sourceId: string; shopId: string | null };

/** "Receipt RCPT-0091 from Anand Stores for INV-0012" under the title RCPT-0091 is "From Anand Stores for INV-0012". */
export function withoutNumber(description: string, number: string): string {
  const start = ['Receipt ', 'POS receipt ', 'Payment ', ''].map((kind) => `${kind}${number}`).find((one) => number !== '' && description.startsWith(one));
  const rest = start === undefined ? description : description.slice(start.length).replace(/^[\s:]+/, '');
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

export function toLedgerLine(raw: unknown): LedgerLine {
  const line = fieldsOf(raw);
  const { cameIn, wentOut } = moved(line);
  const number = words(line.reference);
  return {
    id: words(line.entryId),
    title: number || humanizeCode(words(line.sourceType)) || 'Entry',
    text: withoutNumber(words(line.description) || words(line.remarks), number),
    date: words(line.postingDate),
    amount: cameIn > 0 ? cameIn : wentOut,
    isIn: cameIn > 0,
    after: figure(line.balance),
    sourceType: words(line.sourceType),
    sourceId: words(line.sourceId),
    shopId: words(line.shopId) || null,
  };
}

/** `isCut`: an older server left out the newest lines, so the figures at the end are not right. */
export type LedgerPage = ListPage<LedgerLine> & { atStart: number; atEnd: number; cameIn: number; wentOut: number; isCut: boolean };
/** A page with the newest line first, or the whole of an older server, which has the oldest first. The balances are those of all the days that were asked for. */
export function readLedger(body: unknown, map: (raw: unknown) => LedgerLine): LedgerPage {
  const answer = fieldsOf(unwrapData<unknown>(body));
  const lines = (Array.isArray(answer.lines) ? (answer.lines as unknown[]) : []).map(map);
  const isPaged = 'nextCursor' in answer;
  return {
    items: isPaged ? lines : lines.reverse(),
    next: words(answer.nextCursor) || null,
    total: null,
    atStart: figure(answer.openingBalance),
    atEnd: figure(answer.closingBalance),
    ...moved(answer.totals),
    isCut: answer.truncated === true,
  };
}
