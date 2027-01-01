import { describe, expect, it } from 'vitest';
import { notificationRoute } from '../notification-rules';
import { CHANGE_WORDS, yesText } from './change-words';
import { hrRouteFor } from './hr-links';
import { changedPage, changeFacts, moreToKnow, noRequest, outdatedText, overText, yesRequest } from './pay-change-steps';
import type { PayChange } from './pay-types';

const change = (more: Partial<PayChange> = {}): PayChange => ({
  id: 'c1', kind: 'PAY_SET', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, part: 'Basic pay', now: '₹18,000 a month', next: '₹20,000 a month', day: '2027-01-01', until: null, others: [], seen: 'abc', reason: 'Raise', by: 'Meena Iyer',
  at: '2026-12-24T06:00:00.000Z', refused: null, ...more,
});
const KINDS: Record<string, PayChange> = {
  pay: change({ until: '2027-03-31' }),
  end: change({ kind: 'PAY_END', next: 'Ends', day: '2027-03-31' }),
  mistake: change({ kind: 'PAY_END', next: 'Taken out as a mistake' }),
  account: change({ kind: 'BANK', part: null, now: 'No account', next: 'Asha Rao, •••• 6789, HDFC0000123', seen: null }),
  upi: change({ kind: 'UPI', part: null, now: null, next: 'asha@bank', seen: null }),
};
const refusal = (code: string) => ({ response: { status: 409, data: { success: false, error: { code, message: 'x' } } } });

describe('a change that waits for the Owner', () => {
  it.each<[keyof typeof KINDS, unknown[][]]>([
    ['pay', [['Now', '₹18,000 a month'], ['New', '₹20,000 a month'], ['From', '1 Jan 2027'], ['To', '31 Mar 2027']]],
    ['end', [['Now', '₹18,000 a month'], ['New', 'Ends'], ['Last day', '31 Mar 2027']]],
    ['mistake', [['Now', '₹18,000 a month'], ['New', 'Taken out as a mistake'], ['From', '1 Jan 2027']]],
    ['account', [['Now', 'No account'], ['New', 'Asha Rao, •••• 6789, HDFC0000123'], ['From', '1 Jan 2027']]],
    ['upi', [['Now', null], ['New', 'asha@bank'], ['From', '1 Jan 2027']]],
  ])('says what is now and what would be: %s', (kind, facts) => {
    expect(changeFacts(KINDS[kind])).toEqual(facts);
  });

  it('says what a yes does, and that nothing was there before', () => {
    expect(yesText(KINDS.account, '2026-12-25')).toBe('From 1 Jan 2027 on the bank account of Asha Rao (EMP-1) is: Asha Rao, •••• 6789, HDFC0000123.');
    expect(yesText(KINDS.end, '2026-12-25')).toBe('Basic pay of Asha Rao (EMP-1), ₹18,000 a month, ends on 31 Mar 2027.');
  });

  it('tells what the request does not: that the person has left, and what becomes of other pay', () => {
    const others: PayChange['others'] = [{ pay: '₹25,000 a month', from: '2027-02-01', until: null, effect: 'TAKEN_OUT' }, { pay: '₹18,000 a month', from: '2026-01-05', until: '2026-12-31', effect: 'STAYS' }];
    expect(moreToKnow(change({ others, employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: { on: '2027-01-31' } } }))).toEqual([
      { text: 'Left on 31 Jan 2027.', warns: false },
      { text: '₹25,000 a month from 1 Feb 2027 is taken out and does not count any more.', warns: true },
      { text: '₹18,000 a month from 5 Jan 2026 to 31 Dec 2026 stays as it is.', warns: false },
    ]);
    expect(moreToKnow(change())).toEqual([]);
  });

  it('leads to the pay or to the account of the person, in this app', () => {
    expect(Object.values(KINDS).map((one) => [changedPage(one).title, hrRouteFor(changedPage(one).to)])).toEqual([
      ['Salary', '/hr/employee-salary?id=e1'], ['Salary', '/hr/employee-salary?id=e1'], ['Salary', '/hr/employee-salary?id=e1'], ['Bank and pay', '/hr/employee-bank?id=e1'], ['Bank and pay', '/hr/employee-bank?id=e1'],
    ]);
  });
});

it('the notice of a change opens the page where the Owner decides', () => {
  expect(notificationRoute({ deepLink: '/hr/payroll/changes', referenceType: 'HR', referenceId: null })).toBe('/hr/pay-changes');
});

describe('the yes and the no', () => {
  it('go back with what was seen, and with the reason', () => {
    expect(yesRequest(change())).toEqual({ path: '/payroll/changes/c1/confirm', body: { seen: 'abc' } });
    expect(yesRequest(KINDS.account).body).toEqual({ seen: null });
    expect(noRequest(change(), ' Too early ')).toEqual({ path: '/payroll/changes/c1/refuse', body: { reason: 'Too early' } });
  });

  it('end once somebody was faster, or the change does something else by now', () => {
    expect([outdatedText(change(), [change()]), outdatedText(change(), []), outdatedText(change(), [change({ id: 'c2' })]), outdatedText(change(), [change({ seen: 'def' })])]).toEqual([null, CHANGE_WORDS.decided, CHANGE_WORDS.decided, CHANGE_WORDS.looksDifferent]);
    expect(['CHANGE_DECIDED', 'CHANGE_LOOKS_DIFFERENT', 'BANK_YES_MISSING'].map((code) => overText(refusal(code)))).toEqual([CHANGE_WORDS.decided, CHANGE_WORDS.looksDifferent, null]);
  });
});
