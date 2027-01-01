import { describe, expect, it } from 'vitest';
import { askedText, changeText, isLateAccount, isMistake, leftText, otherText, titleOf, whatOf, yesText } from './change-words';
import { isWaiting, type OtherPay, type PayChange } from './pay-types';

const today = '2026-12-25';
const change = (more: Partial<PayChange> = {}): PayChange => ({
  id: 'c1', kind: 'PAY_SET', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, part: 'Basic pay', now: '₹18,000 a month', next: '₹20,000 a month', day: '2027-01-01',
  until: null, others: [], seen: 's1', reason: 'Raise', by: 'Meena Iyer', at: '2026-12-24T06:00:00.000Z', refused: null, ...more,
});
const BANK = { kind: 'BANK', part: null, reason: null } as const;

describe('a change that waits for the Owner', () => {
  it('says what it is about, by whom and why', () => {
    expect([change(), change(BANK), change({ ...BANK, kind: 'UPI' })].map(whatOf)).toEqual(['Basic pay', 'Bank account', 'UPI ID']);
    expect([titleOf(change()), askedText(change()), askedText(change({ reason: null }))]).toEqual(['Basic pay of Asha Rao (EMP-1)', 'Meena Iyer, 24 Dec 2026. Reason: Raise', 'Meena Iyer, 24 Dec 2026.']);
    const left = (on: string | null) => leftText(change({ employee: { ...change().employee, left: { on } } }));
    expect([leftText(change()), left('2027-01-31'), left(null)]).toEqual([null, 'Left on 31 Jan 2027.', 'Has left.']);
  });

  // As in the website's changes.test.
  it.each<[string, Partial<PayChange>, string]>([
    ['pay', {}, 'From 1 Jan 2027 on Basic pay of Asha Rao (EMP-1) is ₹20,000 a month in place of ₹18,000 a month.'],
    ['pay of a new part', { now: 'None' }, 'From 1 Jan 2027 on Basic pay of Asha Rao (EMP-1) is ₹20,000 a month.'],
    ['a last day', { kind: 'PAY_END', next: 'Ends', day: '2027-03-31' }, 'Basic pay of Asha Rao (EMP-1), ₹18,000 a month, ends on 31 Mar 2027.'],
    ['a mistake', { kind: 'PAY_END', now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01' }, 'Basic pay of Asha Rao (EMP-1), ₹25,000 a month from 1 Feb 2027, is taken out as a mistake, and is never paid.'],
    ['an account', { ...BANK, now: 'Asha Rao, •••• 2222, HDFC0000123', next: 'Asha Rao, •••• 2222 (another number), HDFC0000123' }, 'From 1 Jan 2027 on the bank account of Asha Rao (EMP-1) is: Asha Rao, •••• 2222 (another number), HDFC0000123. Before: Asha Rao, •••• 2222, HDFC0000123.'],
    ['a UPI ID whose day has passed', { ...BANK, kind: 'UPI', now: 'No UPI ID', next: 'asha@bank', day: '2026-12-20' }, 'From today on the UPI ID of Asha Rao (EMP-1) is: asha@bank.'],
    ['an account before a planned one', { ...BANK, now: 'No account', next: 'Asha Rao, •••• 2222', until: '2027-01-31' }, 'From 1 Jan 2027 to 31 Jan 2027 the bank account of Asha Rao (EMP-1) is: Asha Rao, •••• 2222.'],
  ])('says what a yes to %s does', (_, more, sentence) => {
    expect(yesText(change(more), today)).toBe(sentence);
  });

  it('says what a yes does to other pay of the same part', () => {
    const other = (effect: OtherPay['effect'], from: string, until: string | null = null) => otherText({ pay: '₹17,000 a month', from, until, effect });
    expect([other('STAYS', '2027-02-01'), other('TAKEN_OUT', '2027-01-10', '2027-01-20'), other('CHANGES', '2026-01-01', '2026-12-31'), other('CHANGES', '2025-01-01'), other('COMES_BACK', '2027-03-01'), other('END_LOST', '2027-01-02', '2027-03-31')]).toEqual([
      '₹17,000 a month from 1 Feb 2027 stays as it is.', '₹17,000 a month from 10 Jan 2027 to 20 Jan 2027 is taken out and does not count any more.', '₹17,000 a month from 1 Jan 2026 then ends on 31 Dec 2026.',
      '₹17,000 a month from 1 Jan 2025 then goes on without a last day.', '₹17,000 a month from 1 Mar 2027 counts again.', '₹17,000 a month from 2 Jan 2027 was to end on 31 Mar 2027. The new pay goes on after that day.',
    ]);
  });

  it('stands on the page of the person until it is decided, and after a no', () => {
    expect(changeText(change(), today)).toBe('Waits for the Owner: Basic pay, ₹20,000 a month from 1 Jan 2027. Meena Iyer, 24 Dec 2026. Reason: Raise');
    expect(changeText(change({ ...BANK, next: 'Asha Rao, •••• 2222', day: '2026-12-20' }), today)).toMatch(/That day has passed, so it starts on the day of the yes\.$/);
    expect(changeText(change({ kind: 'PAY_END', now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01', reason: null, refused: { by: 'Owner', at: '2027-01-05T06:00:00.000Z', reason: 'No.' } }), today))
      .toBe('The Owner said no on 5 Jan 2027. Reason: No. It was about: Basic pay, ₹25,000 a month from 1 Feb 2027, taken out as a mistake. Meena Iyer, 24 Dec 2026.');
  });

  it('starts later than asked only for an account', () => {
    expect([change({ day: '2026-12-20' }), change({ ...BANK, day: '2026-12-20' }), change({ ...BANK, day: today })].map((one) => isLateAccount(one, today))).toEqual([false, true, false]);
    expect([change({ kind: 'PAY_END', next: 'Ends' }), change({ kind: 'PAY_END', next: 'Taken out as a mistake' }), change()].map(isMistake)).toEqual([false, true, false]);
  });
});

it('an answer that waits is told from one that was saved', () => {
  expect([isWaiting({ waits: true }), isWaiting({ id: 'l1' }), isWaiting({ waits: false }), isWaiting(null), isWaiting(undefined)]).toEqual([true, false, false, false, false]);
});
