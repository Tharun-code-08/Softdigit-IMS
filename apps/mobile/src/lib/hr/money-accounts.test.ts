import { expect, it } from 'vitest';
import { accountHint, accountsToChoose, noAccountText, type MoneyHow } from './money-accounts';
import type { MoneyAccounts } from './pay-types';

const accounts = { hdfc: { id: 'hdfc', name: 'HDFC', kind: 'BANK' }, sbi: { id: 'sbi', name: 'SBI', kind: 'BANK' }, till: { id: 'till', name: 'Till', kind: 'CASH' } } as const;
const books = (more: Partial<MoneyAccounts> = {}): MoneyAccounts => ({ inUse: true, startsOn: '2027-01-01', accounts: Object.values(accounts), suggested: { BANK: 'sbi', UPI: 'hdfc', CASH: 'till' }, ...more });
const choice = (how: MoneyHow, { date = '2027-01-15', data = books() }: { date?: string; data?: MoneyAccounts } = {}) => {
  const { isAsked, accounts: offered, suggested } = accountsToChoose(data, { how, date });
  return [isAsked, offered.map(({ id }) => id).join(' '), suggested];
};

it('offers the accounts that fit to how it was paid, and proposes one', () => {
  expect([choice('BANK'), choice('UPI'), choice('CHEQUE'), choice('CASH'), choice('ANY')]).toEqual([
    [true, 'hdfc sbi', 'sbi'], [true, 'hdfc sbi', 'hdfc'], [true, 'hdfc sbi', ''], [true, 'till', 'till'], [true, 'hdfc sbi till', 'sbi'],
  ]);
  // One that is proposed and not offered is not chosen.
  expect(choice('BANK', { data: books({ suggested: { BANK: 'closed' } }) })).toEqual([true, 'hdfc sbi', '']);
});

it('asks nothing before somebody said how, before the books began, and without books', () => {
  const nothing = [false, '', ''];
  expect([choice(null), choice('BANK', { date: '2026-12-31' }), choice('BANK', { date: '' }), choice('BANK', { data: books({ inUse: false }) }), choice('BANK', { data: books({ startsOn: null }) })]).toEqual([nothing, nothing, nothing, nothing, nothing]);
  expect(accountsToChoose(undefined, { how: 'BANK', date: '2027-01-15' }).isAsked).toBe(false);
  expect(choice('BANK', { date: '2027-01-01' })[0]).toBe(true);
});

it('names the kind of account', () => {
  expect([accountHint('UPI'), accountHint('CASH'), noAccountText('ANY')]).toEqual(['The bank account in the books.', 'The cash account in the books.', 'There is no bank or cash account in the books yet. Ask for one in Accounting.']);
});
