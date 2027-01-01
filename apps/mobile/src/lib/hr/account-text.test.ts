import { describe, expect, it } from 'vitest';
import { accountFormOf, accountProblems, accountRequest, accountSaved, accountText, accountWindow, endsLike, enteredText, enterLabel, isInRecord, isNone, isNumberOf, isUnlisted, notPast, startsText, takeBackAccountRequest, waitingOf, type AccountForm } from './account-text';
import type { AccountLine, AccountWay, BankAccounts } from './employee-pay-types';
import type { PayChange } from './pay-types';

const TODAY = '2026-12-25';
const RECORD = { bankAccountName: 'Asha Rao', bankAccountNumber: '•••• 2222', bankIfsc: 'HDFC0000123' };
const line = (more: Partial<AccountLine> = {}): AccountLine => ({ id: 'l1', way: 'BANK', state: 'CURRENT', from: null, holder: 'Asha Rao', account: '•••• 2222', ifsc: 'HDFC0000123', upi: null, by: null, at: '2026-12-01T06:00:00.000Z', ...more });
const coming = line({ id: 'l2', state: 'COMING', from: '2027-02-01', holder: 'Asha Raman', account: '•••• 4444', ifsc: 'ICIC0000456', by: 'Meena Iyer', at: '2026-12-20T06:00:00.000Z' });
const NONE = { holder: null, account: null, ifsc: null };
const upi = line({ ...NONE, id: 'u1', way: 'UPI', upi: 'asha@bank', from: '2026-10-01' });
const accounts = (more: Partial<BankAccounts> = {}): BankAccounts => ({ version: 7, canChange: true, yes: 'NOT_NEEDED', lines: [line()], waits: false, changes: [], ...more });
const change = (more: Partial<PayChange> = {}): PayChange => ({
  id: 'c1', kind: 'BANK', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, part: null, now: null, next: 'Asha Raman, •••• 4444, ICIC0000456', day: '2027-01-01', until: null, others: [], seen: null, reason: null, by: 'Meena Iyer', at: '2026-12-24T06:00:00.000Z', refused: null, ...more,
});
const refused = change({ id: 'c2', refused: { by: 'Suganya', at: '2026-12-25T06:00:00.000Z', reason: 'No' } });

it('a line says where the money goes, or that there is none', () => {
  expect([accountText(line()), accountText(upi), accountText(line(NONE)), accountText(line({ ...NONE, way: 'UPI' }))]).toEqual(['•••• 2222, Asha Rao, HDFC0000123', 'asha@bank', 'No account', 'No UPI ID']);
  expect([startsText(line()), startsText(coming)]).toEqual(['From before: •••• 2222, Asha Rao, HDFC0000123', 'From 1 Feb 2027: •••• 4444, Asha Raman, ICIC0000456']);
  expect([enteredText(line()), enteredText(coming)]).toEqual(['Taken over from the record of the person.', 'Entered by Meena Iyer on 20 Dec 2026.']);
  expect([isNone(line(NONE)), isNone(line({ ...NONE, ifsc: 'HDFC0000123' }))]).toEqual([true, false]);
  expect([isUnlisted([], RECORD), isUnlisted([upi], RECORD), isUnlisted([line()], RECORD), isUnlisted([], { ...RECORD, bankAccountNumber: null })]).toEqual([true, true, false, false]);
});

describe('the full number of the record', () => {
  const before = line({ state: 'PAST' });
  // Entered on the 20th for today: the number was corrected in the middle, so both end alike.
  const started = line({ id: 'l2', from: TODAY, at: '2026-12-20T06:00:00.000Z' });
  it.each<[string, AccountLine, AccountLine[], object, boolean]>([
    ['says the same', line(), [line()], RECORD, true],
    ['has no name, and neither has the record', line({ holder: null }), [line({ holder: null })], { ...RECORD, bankAccountName: '' }, true],
    ['has another number', line(), [line()], { ...RECORD, bankAccountNumber: '•••• 4444' }, false],
    ['has another name', line(), [line()], { ...RECORD, bankAccountName: 'Asha Raman' }, false],
    ['has another IFSC code', line(), [line()], { ...RECORD, bankIfsc: null }, false],
    ['is on its first day, and the one before ends alike', started, [started, before], RECORD, false],
    ['is on its second day', { ...started, from: '2026-12-24' }, [{ ...started, from: '2026-12-24' }, before], RECORD, true],
    ['was entered from today', { ...started, at: '2026-12-25T06:00:00.000Z' }, [{ ...started, at: '2026-12-25T06:00:00.000Z' }, before], RECORD, true],
    ['is on a page from yesterday, and the next one ends alike', before, [before, { ...started, state: 'COMING' }], RECORD, false],
    ['comes before one that ends alike and has not started', before, [before, { ...started, state: 'COMING', from: '2027-02-01' }], RECORD, true],
  ])('belongs to a line that %s', (_, shown, lines, record, expected) => {
    expect(isInRecord(shown, lines, { ...RECORD, ...record }, TODAY)).toBe(expected);
  });

  it('is shown only while the accounts of now still have that line', () => {
    const isRight = (full: string, now: AccountLine[]) => isNumberOf(line(), full, now, RECORD, TODAY);
    expect([isRight('500011112222', [line()]), isRight('600033334444', [line()]), isRight('500011112222', [line({ state: 'PAST' })]), isRight('500011112222', [line({ id: 'l9', from: TODAY }), line({ state: 'PAST' })]), isRight('500011112222', [])]).toEqual([true, false, false, false, false]);
    expect([endsLike('500011112222', '•••• 2222'), endsLike('12', '••2'), endsLike('500011112222', '•••• 1111')]).toEqual([true, true, false]);
  });
});

it('without the yes of the person an account can only be ended, and what waits taken back', () => {
  const label = (more: Partial<BankAccounts>, way: AccountWay = 'BANK') => enterLabel(way, accounts(more));
  expect([label({}), label({}, 'UPI'), label({ canChange: false }), label({ yes: 'GIVEN' })]).toEqual(['Enter an account', 'Enter a UPI ID', null, 'Enter an account']);
  expect([label({ yes: 'MISSING' }), label({ yes: 'MISSING' }, 'UPI'), label({ yes: 'MISSING', lines: [line(NONE)] }), label({ yes: 'MISSING', lines: [], changes: [change()] }), label({ yes: 'MISSING', lines: [], changes: [refused] })]).toEqual(['No account from a day', null, null, 'No account from a day', null]);
  expect([notPast('BANK', [coming, upi, line(), line({ id: 'l0', state: 'PAST' })]).map(({ id }) => id), waitingOf('BANK', [change(), refused, change({ kind: 'UPI' })]).map(({ id }) => id)]).toEqual([['l2', 'l1'], ['c1']]);
});

describe('the window', () => {
  const at = (from: string, more: Partial<BankAccounts> = {}, ends = false) => accountWindow('BANK', accounts(more), { from, ends });

  it('says what the day does to the accounts that are there', () => {
    expect(at(TODAY).dayHelp).toBe('Today, or a later day within a year. The account before stays in use until then.');
    expect(at(TODAY, { lines: [] }).dayHelp).toBe('Today, or a later day within a year.');
    expect(at('2027-01-15', { lines: [coming, line()] }).dayHelp).toBe('Today, or a later day within a year. The account before stays in use until then. What starts on 1 Feb 2027 stays.');
    expect(at('2027-02-01', { lines: [coming, line()] }).dayHelp).toBe('This takes the place of what is entered for that day.');
  });

  it('says that it waits for the Owner, and not where saving only takes something back', () => {
    const waits = { waits: true, changes: [change()] };
    expect([at(TODAY, waits).waitsForOwner, at(TODAY, waits, true).waitsForOwner, at(TODAY, { ...waits, lines: [] }, true).waitsForOwner, at(TODAY).waitsForOwner]).toEqual([true, true, false, false]);
    expect([at(TODAY).offersNone, at(TODAY, { lines: [] }).offersNone, at(TODAY, { lines: [], changes: [change()] }).offersNone, at(TODAY, { yes: 'MISSING' })]).toMatchObject([true, false, true, { offersNone: false, canOnlyEnd: true }]);
  });

  const form = (more: Partial<AccountForm> = {}): AccountForm => ({ ...accountFormOf(accounts(), TODAY), ...more });
  const typed = form({ holder: ' Asha Raman ', account: '6000 3333 4444', ifsc: 'ICIC0000456' });

  it('asks for every field of its way, and for none when there is none from then on', () => {
    expect(accountProblems('BANK', form({ holder: '  ' }))).toEqual({ holder: 'Type the name on the account.', account: 'Type the full account number.', ifsc: 'An IFSC code has 11 characters, such as HDFC0000123.' });
    expect([accountProblems('UPI', form()), accountProblems('BANK', form({ ends: true })), accountProblems('BANK', { ...typed, from: '' })]).toEqual([{ upi: 'A UPI ID looks like name@bank.' }, {}, { from: 'Choose a day.' }]);
    expect(accountFormOf(accounts({ yes: 'MISSING' }), TODAY)).toMatchObject({ from: TODAY, ends: true });
  });

  it('sends the fields of its way alone, with the version it was opened with', () => {
    expect(accountRequest('e1', 'BANK', typed, 7)).toEqual({ path: '/payroll/employees/e1/bank-accounts', body: { way: 'BANK', from: TODAY, version: 7, holder: 'Asha Raman', account: '6000 3333 4444', ifsc: 'ICIC0000456' } });
    expect(accountRequest('e1', 'UPI', form({ upi: ' asha@bank ' }), 7).body).toEqual({ way: 'UPI', from: TODAY, version: 7, upi: 'asha@bank' });
    expect(accountRequest('e1', 'BANK', { ...typed, ends: true }, 7).body).toEqual({ way: 'BANK', from: TODAY, version: 7, ...NONE });
    expect(takeBackAccountRequest('e1', coming, 7)).toEqual({ method: 'DELETE', path: '/payroll/employees/e1/bank-accounts/l2', params: { version: 7 } });
  });

  it('says what came of it, and never that it was saved while it waits', () => {
    const said = (more: Partial<BankAccounts>, ends = false) => accountSaved('BANK', { ...typed, ends }, 7, accounts(more));
    expect([said({ version: 8 }), said({ version: 8 }, true), said({}), said({ waits: true }), said({ waits: true, changes: [change()] }), said({ waits: true, changes: [refused, change({ kind: 'UPI' })] }), said({ takenBack: true, waits: true })]).toEqual([
      'Account saved from 25 Dec 2026', 'No account from 25 Dec 2026', 'Nothing was changed. The same is saved for 25 Dec 2026 already.', 'Nothing was changed. The same is saved for 25 Dec 2026 already.', 'Sent to the Owner',
      'Nothing was changed. The same is saved for 25 Dec 2026 already.', 'The change that was waiting is taken back.',
    ]);
  });
});
