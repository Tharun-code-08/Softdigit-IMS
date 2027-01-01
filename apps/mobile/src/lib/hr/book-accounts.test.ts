import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountGroups, accountOptions, accountProblems, accountRequest, accountStart, accountText, BOOK_WORDS, changeLabel, type AccountRow, type BookAccounts } from './book-accounts';

const row = (more: Partial<AccountRow> = {}): AccountRow => ({ row: 'GROSS', name: 'Salaries', group: 'COST', account: { id: 'a1', name: 'Salary expense' }, isStart: false, canPost: true, mayChange: true, ...more });
const books: BookAccounts = { inUse: true, startsOn: '2026-04-01', version: 3, rows: [], choices: { COST: [{ id: 'a1', name: 'Salary expense' }, { id: 'a2', name: 'Wages' }], OWED: [], DEDUCTION: [], ADVANCE: [] } };

it('the accounts in the books have the words of the website', () => {
  const text = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/payroll/setup/AccountsCard.tsx'), 'utf8').replace(/\r/g, '');
  const all = (['COST', 'OWED', 'DEDUCTION', 'ADVANCE'] as const).map((group) => row({ group, account: null }));
  const said = [...Object.values(BOOK_WORDS), ...accountGroups({ rows: all }, true).map(({ group, title }) => `['${group}', '${title}']`), ...Object.values(accountProblems(row(), '')), ', start value', `'${accountOptions(row(), books)[0].label}'`, 'Start value: '];
  expect(said.filter((words) => !text.includes(words))).toEqual([]);
});

describe('the lines', () => {
  it('say their account, and whether it is the one of the start', () => {
    expect([accountText(row()), accountText(row({ isStart: true })), accountText(row({ account: null })), accountText(row({ canPost: false }))]).toEqual(['Salary expense', 'Salary expense, start value', 'No account yet', 'No account yet']);
    expect([changeLabel(row()), changeLabel(row({ canPost: false }))]).toEqual(['Change', 'Choose']);
  });

  it('stand in their groups, with what is missing and what is the Owner’s', () => {
    const rows = [row({ group: 'OWED', mayChange: false }), row(), row({ row: 'PF', account: null })];
    expect(accountGroups({ rows }, false).map(({ title, rows: own, missing, isOwners }) => [title, own.length, missing, isOwners])).toEqual([['What pay costs', 2, 1, false], ['What is owed', 1, 0, true]]);
    expect(accountGroups({ rows }, true).some(({ isOwners }) => isOwners)).toBe(false);
    // Nobody may change a cost for another reason, such as without the right: that is not about the Owner.
    expect(accountGroups({ rows: [row({ mayChange: false })] }, false)[0].isOwners).toBe(false);
  });
});

describe('another account', () => {
  it('starts with the one of now, unless it is not in the list any more', () => {
    expect([accountStart(row(), books), accountStart(row({ isStart: true }), books), accountStart(row({ isStart: true, account: null }), books), accountStart(row({ account: { id: 'gone', name: 'Old' } }), books)]).toEqual(['a1', 'START', '', '']);
    expect(accountOptions(row({ isStart: true }), books).map(({ label }) => label)).toEqual(['Start value: Salary expense', 'Salary expense', 'Wages']);
  });

  it('goes back to the start account only where there is one', () => {
    expect([accountProblems(row(), 'START'), accountProblems(row({ isStart: true }), 'START')]).toEqual([{}, {}]);
    expect([accountProblems(row({ isStart: true, account: null }), 'START'), accountProblems(row(), '')]).toEqual(Array(2).fill({ accountId: 'Choose an account from the list.' }));
    expect(accountRequest(row(), 'START', books)).toEqual({ method: 'PUT', path: '/payroll/setup/accounts/GROSS', body: { accountId: null, version: 3 } });
    expect(accountRequest(row(), 'a2', books).body).toEqual({ accountId: 'a2', version: 3 });
  });
});
