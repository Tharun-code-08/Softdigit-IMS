import type { Employee, EmployeeSecret, HrAccountWay, HrBankAccount } from '@prisma/client';
import { versionOn } from '../hr-setup/shift-times';
import { maskNumber } from './employee-secrets';
import { changedFields, type HrChange } from './hr-history';

/**
 * Where the salary of a person can go, by date: a bank account and a UPI ID, each with lines of its own. No database here.
 * A line holds from its first day, or without one from any day, until the next line. One without anything says that there
 * is none from its day. The employee's record has a copy of what holds today.
 */
export type Sealed = Pick<EmployeeSecret, 'hint' | 'kekId' | 'wrappedKey' | 'ciphertext'>;
export type AccountFacts = { holder: string | null; ifsc: string | null; upiId: string | null; sealed: Sealed | null };
/** `applied`: it has reached the record. */
export type AccountLine = AccountFacts & Pick<HrBankAccount, 'id' | 'way' | 'validFrom' | 'applied' | 'enteredAt'>;
/** `bankAccountNumber`: the plain column, empty once the number is sealed. */
export type BankRecord = Pick<Employee, 'bankAccountName' | 'bankAccountNumber' | 'bankIfsc' | 'upiId'> & { secrets: (Sealed & Pick<EmployeeSecret, 'kind'>)[] };
/** Gives the number behind a seal, and throws when it does not open. */
type Open = (sealed: Sealed) => string;
/**
 * COPY: the day of the line has come. It goes into the record whatever that says, or the account before it would come back.
 * ADD: the record was changed, on the form or by an older server, or the number of the line does not open any more. What the
 * record says becomes a line from today.
 * SEAL: the same number behind another seal. The line gets the one of the record, so that nobody has to open both again.
 */
type Step = { do: 'NOTHING' | 'ADD' } | { do: 'COPY' | 'SEAL'; line: AccountLine };

const NONE: AccountFacts = { holder: null, ifsc: null, upiId: null, sealed: null };

/** The line that holds on a day: the newest first day up to it, and of two from the same day the one entered last. */
export function accountOn(lines: readonly AccountLine[], way: HrAccountWay, day: Date): AccountLine | null {
  // Of two from the same day versionOn takes the one that comes first.
  const lastEnteredFirst = lines.filter((line) => line.way === way).sort((a, b) => b.enteredAt.getTime() - a.enteredAt.getTime());
  return versionOn(lastEnteredFirst, day) ?? null;
}

export function accountState(lines: readonly AccountLine[], line: AccountLine, today: Date): 'CURRENT' | 'COMING' | 'PAST' {
  if (line.validFrom && line.validFrom > today) return 'COMING';
  return line === accountOn(lines, line.way, today) ? 'CURRENT' : 'PAST';
}

/** What another account changes, for the history. A number is named by its end, also when the one before ends alike. */
export function accountChanges(before: AccountFacts | null, after: AccountFacts | null, open: Open): HrChange[] {
  const [from, to] = [before ?? NONE, after ?? NONE];
  const ofNumber = isSameNumber(from.sealed, to.sealed, open) ? [] : [{ field: 'bankAccountNumber', from: from.sealed && maskNumber(from.sealed.hint), to: to.sealed && maskNumber(to.sealed.hint) }];
  const named = ({ holder, ifsc, upiId }: AccountFacts) => ({ bankAccountName: holder, bankIfsc: ifsc, upiId });
  const changed = (...fields: ('bankAccountName' | 'bankIfsc' | 'upiId')[]) => changedFields(named(from), named(to), fields);
  return [...changed('bankAccountName'), ...ofNumber, ...changed('bankIfsc', 'upiId')];
}

/**
 * What the record says, an empty text being none. Null for the bank account while its number is still in the plain column:
 * EmployeeSecretsBackfillService seals it first.
 */
export function recordAccounts({ bankAccountName, bankAccountNumber, bankIfsc, upiId, secrets }: BankRecord): Record<HrAccountWay, AccountFacts | null> {
  const secret = secrets.find(({ kind }) => kind === 'BANK_ACCOUNT');
  const sealed = secret ? { hint: secret.hint, kekId: secret.kekId, wrappedKey: secret.wrappedKey, ciphertext: secret.ciphertext } : null;
  return {
    BANK: bankAccountNumber ? null : { ...NONE, holder: bankAccountName || null, ifsc: bankIfsc || null, sealed },
    UPI: { ...NONE, upiId: upiId || null },
  };
}

/**
 * Whether a line says what the record says. A number that is sealed twice has two different seals, so those are opened.
 * Null when that of the record does not open: then nobody can say. When only that of the line does not open, the line is of no
 * use any more and counts as another account.
 */
export function isSameAccount(line: AccountFacts, record: AccountFacts, open: Open): boolean | null {
  if (line.holder !== record.holder || line.ifsc !== record.ifsc || line.upiId !== record.upiId) return false;
  return isSameNumber(line.sealed, record.sealed, open);
}

/** Null: the vault cannot say it. */
export function isSameNumber(line: Sealed | null, record: Sealed | null, open: Open): boolean | null {
  if (!line || !record) return line === record;
  if (line.ciphertext === record.ciphertext) return true;
  const number = opened(record, open);
  return number === null ? null : opened(line, open) === number;
}

function opened(sealed: Sealed, open: Open): string | null {
  try {
    return open(sealed);
  } catch {
    return null;
  }
}

/** What makes the lines of a way and the record say the same today. */
export function nextStep(lines: readonly AccountLine[], way: HrAccountWay, record: AccountFacts | null, today: Date, open: Open): Step {
  const line = accountOn(lines, way, today);
  if (line && !line.applied) return { do: 'COPY', line };
  // The record is at a later day already: this run began before midnight, or the clocks of the company were set back.
  if (lines.some((other) => other.way === way && other.applied && other.validFrom && other.validFrom > today)) return { do: 'NOTHING' };
  const isSame = record && isSameAccount(line ?? NONE, record, open);
  if (isSame === false) return { do: 'ADD' };
  return isSame && line && line.sealed?.ciphertext !== record.sealed?.ciphertext ? { do: 'SEAL', line } : { do: 'NOTHING' };
}
