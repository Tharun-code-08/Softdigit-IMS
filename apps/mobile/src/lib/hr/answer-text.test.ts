import { describe, expect, it } from 'vitest';
import { answerDone, answerWords, inPlaceText, leaveFacts, leaveFollows, phoneQuestion, stillWaits } from './answer-text';
import { checkIn, correction, leaveDetail, newPhone, permission } from './approval-fixtures';
import { at, closed, monthDay, punch } from './attendance-fixtures';

describe('the window of an answer', () => {
  it('asks for a reason to say no, and lets somebody write an answer to a yes', () => {
    for (const line of [correction(), permission()]) {
      expect(answerWords(line, false)).toMatchObject({ title: 'Reject this request?', label: 'Reject', field: { label: 'Reason', required: true, hint: 'Required. The person can read it.' } });
      expect(answerWords(line, true)).toMatchObject({ title: 'Approve this request?', label: 'Approve', field: { label: 'Answer', required: false } });
    }
  });

  it('asks why somebody who was refused at the phone is accepted', () => {
    expect(answerWords(checkIn({}, punch({ id: 'p7', state: 'REFUSED' })), true)).toMatchObject({ title: 'Accept this check-in?', field: { label: 'Reason', required: true, hint: 'Required. It stands in the change history.' } });
    expect(answerWords(checkIn(), true).field).toBeNull();
    expect(answerWords(checkIn({}, punch({ id: 'p7', kind: 'OUT', state: 'TO_CHECK' })), false).title).toBe('Reject this check-out?');
  });

  it('says what follows', () => {
    expect(answerWords(correction(), false).follows).toBe('Then the day stays as it is.');
    expect(answerWords(permission(), false).follows).toBe('Then time away counts as late, early or missed.');
    expect(answerWords(checkIn(), false).follows).toMatch(/It stays on record\.$/);
  });

  it('warns when a result by hand takes the pay anyway', () => {
    const day = closed({ corrected: { times: null, result: { id: 'c1', reason: 'Seen', by: 'Meena', at: at('10:00'), first: 'ABSENT', second: 'ABSENT' }, lookAgain: null } });
    expect(answerWords(correction({ day }), true).warning).toMatch(/^HR has set the result of this day\./);
    expect(answerWords(correction({ day }), false).warning).toBeNull();
    expect(answerWords(correction(), true).warning).toBeNull();
  });

  it('tells what the day became, and when it still waits', () => {
    const [settled, open] = [{ after: monthDay() }, { after: monthDay({ waiting: true }) }];
    expect(answerDone(correction(), true, settled)).toBe('The request is approved. Present, in 08:58, out 18:04, worked 8 h 6 min');
    expect(answerDone(correction(), false, { after: null })).toBe('The request is rejected');
    expect(answerDone(checkIn(), true, { after: null })).toBe('The check-in is accepted');
    expect([stillWaits(correction(), true, open), stillWaits(correction(), true, settled), stillWaits(checkIn(), true, open)]).toEqual([true, false, false]);
  });
});

describe('the window of leave', () => {
  it('has the balance, who else is away, earlier leave and the reason', () => {
    const casual = leaveDetail().type;
    const detail = leaveDetail({
      noticeUntil: '2027-01-31',
      away: [{ employeeId: 'e2', name: 'Ravi', dates: ['2026-12-28', '2026-12-29'] }],
      past: [
        { id: 'l0', type: casual, from: '2026-11-02', to: '2026-11-03', days: 2, status: 'APPROVED' },
        { id: 'l9', type: casual, from: '2026-10-05', to: '2026-10-05', days: 1, status: 'REJECTED' },
      ],
    });
    expect(leaveFacts(detail, 1)).toEqual([
      'Casual leave',
      '3 days, 1 of them unpaid. Balance: 2 now, 0 after.',
      'In the notice period. The last working day is 31 Jan 2027.',
      'Also on leave in this shop: Ravi (28 to 29 Dec 2026).',
      'Earlier leave: Casual, 2 to 3 Nov 2026 (2 days); Casual, 5 Oct 2026 (rejected).',
      '“Family visit”',
    ]);
    expect(leaveFacts(leaveDetail({ count: null }), 1)).toEqual(['Casual leave', '“Family visit”']);
  });

  it('says in whose place somebody decides', () => {
    expect(leaveFollows(leaveDetail(), true)).toBe('Then these days count as leave, in Attendance and in the balance.');
    expect(leaveFollows(leaveDetail({ waitingFor: { as: 'MANAGER', name: 'Ravi', designation: null } }), false)).toMatch(/balance\. You decide in place of Ravi, manager, who is told\.$/);
    expect([inPlaceText({ as: 'HR', name: 'Meena', designation: null }), inPlaceText(null)]).toEqual([null, null]);
  });
});

describe('the question about a phone', () => {
  it('names both phones and since when the new one is there', () => {
    const question = phoneQuestion(newPhone(), 'approve');
    expect(question?.title).toBe('Approve “Vivo Y18”?');
    expect(question?.message).toBe('Asha Rao, first used 23 Dec 2026, 08:50.\n\nThis becomes the phone of Asha Rao. The old phone, “Redmi 9”, is signed out of the HR app in your company.');
  });

  it('says what signing out does not touch', () => {
    const line = newPhone({ phone: { id: 'x', name: null, firstSeenAt: at('08:50'), old: null } });
    expect(phoneQuestion(line, 'sign-out')).toMatchObject({ title: 'Sign out the phone without a name?', label: 'Sign out', done: 'Phone signed out' });
    expect(phoneQuestion(line, 'approve')?.message).not.toContain('old phone');
    expect(phoneQuestion({ name: 'Asha Rao', phone: null }, 'approve')).toBeNull();
  });
});
