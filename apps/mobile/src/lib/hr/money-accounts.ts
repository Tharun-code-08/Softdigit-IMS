import type { MoneyAccounts, PaidHow } from '@/lib/hr/pay-types';

/**
 * Which bank or cash account of the books some money left, or came back to. It is asked only for a day on which the books are in use.
 * The website's payroll/payments/MoneyAccount, payroll/owed/OwedAccount and dues/DueMoney, which ask the same.
 */

/** ANY: nobody says how, so any account fits, and that of the bank is proposed. Null: somebody still has to say how, and until then nothing is asked. */
export type MoneyHow = PaidHow | 'ANY' | null;

type Choice = { isAsked: boolean; accounts: MoneyAccounts['accounts']; /** '' when none is proposed. */ suggested: string };
const NOT_ASKED: Choice = { isAsked: false, accounts: [], suggested: '' };

/** `data`: undefined while it is not known. */
export function accountsToChoose(data: MoneyAccounts | undefined, { how, date }: { how: MoneyHow; date: string }): Choice {
  if (how === null || !data?.inUse || !data.startsOn || !date || date < data.startsOn) return NOT_ASKED;
  const accounts = how === 'ANY' ? data.accounts : data.accounts.filter(({ kind }) => kind === (how === 'CASH' ? 'CASH' : 'BANK'));
  const suggested = data.suggested[how === 'ANY' ? 'BANK' : how];
  return { isAsked: true, accounts, suggested: accounts.find(({ id }) => id === suggested)?.id ?? '' };
}

const kindText = (how: MoneyHow) => (how === 'CASH' ? 'cash' : how === 'ANY' ? 'bank or cash' : 'bank');
export const accountHint = (how: MoneyHow) => `The ${kindText(how)} account in the books.`;
export const noAccountText = (how: MoneyHow) => `There is no ${kindText(how)} account in the books yet. Ask for one in Accounting.`;
export const CHOOSE_ACCOUNT = 'Choose an account from the list.';
