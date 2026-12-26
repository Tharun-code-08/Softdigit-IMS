import type { AccountLine, AccountWay } from '@/hooks/use-bank-accounts';
import type { PayChange } from '@/hooks/use-pay-changes';
import type { Employee } from '@/hooks/use-employees';
import { formatDate } from '../data/dates';
import { dayOf } from '../job/job-text';

export const WORDS: Record<AccountWay, { title: string; enter: string; one: string; none: string; saved: string }> = {
  BANK: { title: 'Bank account', enter: 'Enter an account', one: 'account', none: 'No account', saved: 'Account saved' },
  UPI: { title: 'UPI ID', enter: 'Enter a UPI ID', one: 'UPI ID', none: 'No UPI ID', saved: 'UPI ID saved' },
};

/** A line without anything says that there is none from its day. */
export const isNone = ({ holder, account, ifsc, upi }: AccountLine) => !(holder || account || ifsc || upi);

/** What waits for the Owner, of one way. */
export const waitingOf = (way: AccountWay, changes: readonly PayChange[] = []) => changes.filter(({ kind, refused }) => kind === way && !refused);

/** An account from before can be there in parts only. */
export const accountText = (line: AccountLine) => [line.account, line.holder, line.ifsc, line.upi].filter(Boolean).join(', ') || WORDS[line.way].none;

export const enteredText = ({ by, at }: AccountLine) => (by ? `Entered by ${by} on ${formatDate(dayOf(at))}.` : 'Taken over from the record of the person.');

type InRecord = Pick<Employee, 'bankAccountName' | 'bankAccountNumber' | 'bankIfsc'>;

/**
 * Whether the full number, which comes from the record of the person, is surely the one of this line: both say the same, and
 * on the first day of a line that was entered ahead, the one before it differs in what is shown.
 */
export function isInRecord(line: AccountLine, lines: readonly AccountLine[], record: InRecord, today: string): boolean {
  if (line.account !== record.bankAccountNumber || line.holder !== (record.bankAccountName || null) || line.ifsc !== (record.bankIfsc || null)) return false;
  const isFirstDay = line.from === today && dayOf(line.at) < today;
  return !lines.some((other) => other.id !== line.id && other.account === line.account
    // On a page that was opened before its day, a line still says that it is coming.
    && (other.state === 'COMING' ? other.from! <= today : isFirstDay && other.holder === line.holder && other.ifsc === line.ifsc));
}

/** The record has a number and no line has one: it is taken over a little later. */
export const isUnlisted = (lines: readonly AccountLine[], record: InRecord) => !!record.bankAccountNumber && lines.every(({ account }) => !account);

/** Whether a full number ends as the masked one says. */
export const endsLike = (full: string, masked: string) => full.endsWith(masked.replace(/^•+ ?/, ''));
