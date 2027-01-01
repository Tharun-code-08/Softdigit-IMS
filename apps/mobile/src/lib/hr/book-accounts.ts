import type { HrRequest } from '@/lib/hr/answer-request';
import { CHOOSE_ACCOUNT } from '@/lib/hr/money-accounts';

/** Which account in the books each kind of line of a payslip goes to. The website's features/hr/payroll/setup/AccountsCard and hooks/use-pay-books. */

export type RowGroup = 'COST' | 'OWED' | 'DEDUCTION' | 'ADVANCE';
/** A kind of line of the payslips, or a pay part, with the account that its amounts go to. */
export type AccountRow = {
  row: string;
  name: string;
  group: RowGroup;
  /** Null: none that takes an entry. Without an id it is only made when the new payroll starts. */
  account: { id: string | null; name: string } | null;
  /** Nobody has chosen another one. */
  isStart: boolean;
  canPost: boolean;
  mayChange: boolean;
};
/** `inUse`: the books are active. Without them there are no rows and no choices. `version`: the one of Pay setup. */
export type BookAccounts = { inUse: boolean; startsOn: string | null; version: number; rows: AccountRow[]; choices: Record<RowGroup, { id: string; name: string }[]> };

export const BOOK_WORDS = {
  title: 'Accounts in the books',
  about: 'A run goes into the books when it is approved, dated the last day of its month, or for a last pay the last working day. Runs of the payroll of before never do.',
  none: 'No account yet',
  onlyOwner: 'Only the Owner changes this.',
  hint: 'This counts from the next entry on. Entries that stand do not move.',
  done: 'Account saved',
} as const;
const GROUPS: readonly [RowGroup, string][] = [['COST', 'What pay costs'], ['OWED', 'What is owed'], ['DEDUCTION', 'Deductions'], ['ADVANCE', 'Advances']];
/** Once payments look for them there, only the Owner changes these. */
const KEPT: readonly RowGroup[] = ['OWED', 'ADVANCE'];

const isThere = ({ account, canPost }: Pick<AccountRow, 'account' | 'canPost'>) => account !== null && canPost;
export const accountText = (row: Pick<AccountRow, 'account' | 'canPost' | 'isStart'>) => (row.account !== null && row.canPost ? `${row.account.name}${row.isStart ? ', start value' : ''}` : BOOK_WORDS.none);
export const changeLabel = (row: Pick<AccountRow, 'account' | 'canPost'>) => (isThere(row) ? 'Change' : 'Choose');
/** `missing`: how many of its lines have no account. `isOwners`: to somebody who may change the others. */
export const accountGroups = ({ rows: all }: Pick<BookAccounts, 'rows'>, isOwner: boolean) =>
  GROUPS.flatMap(([group, title]) => {
    const rows = all.filter((row) => row.group === group);
    if (rows.length === 0) return [];
    return [{ group, title, rows, missing: rows.filter((row) => !isThere(row)).length, isOwners: !isOwner && KEPT.includes(group) && rows.some(({ mayChange }) => !mayChange) }];
  });

/** A list cannot have an entry without a value. */
const START = 'START';
/** One that takes no entries any more is not in the list, so somebody has to choose. */
export function accountStart({ group, account, isStart }: AccountRow, { choices }: Pick<BookAccounts, 'choices'>): string {
  if (isStart) return account ? START : '';
  return choices[group].find(({ id }) => id === account?.id)?.id ?? '';
}
export const accountOptions = ({ group, account, isStart }: AccountRow, { choices }: Pick<BookAccounts, 'choices'>) => [
  { value: START, label: isStart && account ? `Start value: ${account.name}` : 'Start value' }, ...choices[group].map(({ id, name }) => ({ value: id, label: name })),
];
export const accountProblems = ({ account, isStart }: AccountRow, accountId: string): Record<string, string> => (accountId && !(accountId === START && isStart && !account) ? {} : { accountId: CHOOSE_ACCOUNT });
export const accountRequest = ({ row }: Pick<AccountRow, 'row'>, accountId: string, { version }: Pick<BookAccounts, 'version'>): HrRequest => ({
  method: 'PUT', path: `/payroll/setup/accounts/${encodeURIComponent(row)}`, body: { accountId: accountId === START ? null : accountId, version },
});
