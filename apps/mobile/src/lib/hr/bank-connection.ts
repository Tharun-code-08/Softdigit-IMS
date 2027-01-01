import { paise, sentAmount } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { stampText } from '@/lib/hr/clock';
import { inOneLine } from '@/lib/hr/job-text';
import { rupees } from '@/lib/hr/payroll-format';

/** The bank from which salaries are paid. Only the Owner sees it, and only where it is switched on. The website's features/hr/payroll/setup/BankConnectionCard and hooks/use-bank-pay. */

/** `isReady`: false while there is no connection to it yet. */
export type BankChoice = { code: string; name: string; isReady: boolean };
export type BankConnection = { bank: string; name: string; isOn: boolean; accountEnding: string; ifsc: string; monthlyLimit: string; testedAt: string | null };
export type BankSettings = { banks: BankChoice[]; connection: BankConnection | null };
/** What the bank said to a test. Nothing is paid by it. */
export type BankTest = { ok: boolean; message: string };

export const BANK_WORDS = {
  title: 'Bank for salaries',
  about: "Pay salaries from your company's own bank account, from the page of a payroll run.",
  noneReady: 'No bank can be connected yet. Use a bank file.',
  testFailed: 'The test did not go through. Try again.',
  sealed: 'The account is stored sealed. After a change of the account it has to be tested again.',
  limit: 'Most that may go out in one month, in rupees',
  isOn: 'Pay salaries through this connection',
  saved: 'Saved. Test the connection before you pay.',
} as const;
/** While a window about it is open. */
export const BANK_NOTES = {
  changed: 'The bank connection is another one than when you opened this window. Close it and look at the connection again.',
  /** After a lost answer, beside the one above. */
  mayBeOwn: 'That can be your own change, for which no answer came back.',
} as const;

export const readyBanks = ({ banks }: Pick<BankSettings, 'banks'>) => banks.filter(({ isReady }) => isReady);
export function notReadyText({ banks }: Pick<BankSettings, 'banks'>): string | null {
  const planned = banks.filter(({ isReady }) => !isReady).map(({ name }) => name);
  return planned.length > 0 ? `Not ready yet: ${inOneLine(planned)}.` : null;
}
export const connectionFacts = ({ name, accountEnding, ifsc, monthlyLimit, isOn, testedAt }: BankConnection) => [
  { label: 'Bank', value: name }, { label: 'Paying account', value: `ending ${accountEnding}, ${ifsc}` }, { label: 'Most in one month', value: rupees(monthlyLimit) },
  { label: 'Status', value: !isOn ? 'Switched off' : testedAt ? `Tested ${stampText(testedAt)}` : 'Not tested yet' },
];

/** `account`: only a new number. The saved one never comes to the phone. */
export type BankForm = { bank: string; account: string; ifsc: string; monthlyLimit: string; isOn: boolean };
export const bankStart = ({ banks, connection }: BankSettings): BankForm => {
  const ready = readyBanks({ banks });
  return { bank: connection?.bank ?? (ready.length === 1 ? ready[0].code : ''), account: '', ifsc: connection?.ifsc ?? '', monthlyLimit: connection?.monthlyLimit ?? '', isOn: connection?.isOn ?? true };
};
/** The same bank can keep its account. */
const keepsAccount = ({ connection }: Pick<BankSettings, 'connection'>, { bank }: Pick<BankForm, 'bank'>) => connection !== null && connection.bank === bank;
export const accountHint = (settings: Pick<BankSettings, 'connection'>, typed: Pick<BankForm, 'bank'>) => (keepsAccount(settings, typed) ? `Leave empty to keep the account ending ${settings.connection?.accountEnding}.` : undefined);
export const bankProblems = (settings: Pick<BankSettings, 'connection'>, typed: BankForm): Record<string, string> => ({
  ...(typed.bank ? {} : { bank: 'Choose the bank.' }), ...(keepsAccount(settings, typed) || typed.account.trim() ? {} : { account: 'Type the account number.' }),
  ...(typed.ifsc.trim() ? {} : { ifsc: 'Type the IFSC.' }), ...(paise(sentAmount(typed.monthlyLimit)) > 0 ? {} : { monthlyLimit: 'Type the most that may go out in one month.' }),
});
/** It has no version, and an account that is left empty stays as it is. So a window compares the connection of now with the one that it shows. A test changes nothing of it. */
export function isOtherConnection({ connection: openedWith }: Pick<BankSettings, 'connection'>, { connection: now }: Pick<BankSettings, 'connection'>): boolean {
  const facts = (one: BankConnection | null) => JSON.stringify(one && [one.bank, one.accountEnding, one.ifsc, one.monthlyLimit, one.isOn]);
  return facts(openedWith) !== facts(now);
}
const PATH = '/payroll/bank-connection';
export const bankRequest = ({ bank, account, ifsc, monthlyLimit, isOn }: BankForm): HrRequest => ({
  method: 'PUT', path: PATH, body: { bank, ...(account.trim() ? { account: account.trim() } : {}), ifsc: ifsc.trim().toUpperCase(), monthlyLimit: sentAmount(monthlyLimit), isOn },
});
export const BANK_TEST: HrRequest = { path: `${PATH}/test` };
