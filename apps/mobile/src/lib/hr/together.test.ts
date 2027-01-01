import { describe, expect, it } from 'vitest';
import { checkIn, checkOut, correction, extraLine, extraTime, holidayLine, leave, newPhone, openDay, permission } from './approval-fixtures';
import type { HrApproval } from './approval-line';
import { closed, monthDay, punch, resultLine } from './attendance-fixtures';
import { manyOutcome, manyWords } from './many-text';
import { canGoTogether, manyAnswered, manyRequest, togetherOf } from './together';

/** As it goes over the line: what is undefined is left out. */
const sent = (...of: Parameters<typeof manyRequest>) => {
  const { path, body } = manyRequest(...of);
  return [path, JSON.parse(JSON.stringify(body))];
};

describe('what can be decided together', () => {
  it('is one kind at a time, and never a no to an automatic end or to extra time', () => {
    expect([togetherOf('CHECK_IN'), togetherOf('CHECK_OUT'), togetherOf('EXTRA_TIME')]).toEqual([{ yes: 'Accept', no: true }, { yes: 'Confirm', no: false }, { yes: 'Confirm', no: false }]);
    for (const kind of ['DAY', 'HOLIDAY_WORK', 'AFTER_LOCK', 'NEW_PHONE', 'NOTICE', undefined] as const) expect(togetherOf(kind)).toBeNull();
  });

  it('is no line that is decided by itself, or only by the Owner', () => {
    for (const line of [correction(), leave(), permission(), checkIn(), checkOut(), extraLine()]) {
      expect(canGoTogether(line)).toBe(true);
      expect(canGoTogether({ ...line, onlyOwner: true })).toBe(false);
      expect(canGoTogether({ ...line, alone: 'TOO_OLD' })).toBe(false);
    }
    for (const line of [openDay(), holidayLine(), newPhone()]) expect(canGoTogether(line)).toBe(false);
  });

  it('has everything that is sent about it', () => {
    for (const line of [leave({ leave: null }), permission({ permission: null }), checkIn({ punchId: 'gone' }), checkOut({ day: null }), extraLine({ extra: null })]) expect(canGoTogether(line)).toBe(false);
  });
});

describe('what is sent for many', () => {
  const second = (line: HrApproval): HrApproval => ({ ...line, id: `${line.id}b`, employeeId: 'e9' });

  it('requests, with what each takes', () => {
    expect(sent([correction(), second(correction())], true)).toEqual(['/hr-approvals/corrections/decide', { ids: ['r1', 'r1b'], decision: 'APPROVED' }]);
    expect(sent([leave(), second(leave())], true, 'Enjoy')).toEqual(['/hr-approvals/requests/decide', { requests: [{ id: 'l1', seen: { days: 3, unpaidDays: 1 } }, { id: 'l1b', seen: { days: 3, unpaidDays: 1 } }], decision: 'APPROVED', comment: 'Enjoy' }]);
    expect(sent([permission()], true)).toEqual(['/hr-approvals/requests/decide', { requests: [{ id: 'm1', seen: { minutes: 150, unpaidMinutes: 30 } }], decision: 'APPROVED' }]);
    expect(sent([leave()], false, 'Stock count')).toEqual(['/hr-approvals/requests/decide', { requests: [{ id: 'l1' }], decision: 'REJECTED', comment: 'Stock count' }]);
  });

  it('check-ins, automatic ends and extra time', () => {
    expect(sent([checkIn()], false, 'Not there')).toEqual(['/attendance/punches/decide', { ids: ['p7'], verdict: 'REJECTED', undecided: true, reason: 'Not there' }]);
    const end = checkOut();
    expect(sent([end], true)).toEqual(['/attendance/ends/confirm', { days: [{ employeeId: 'e2', date: '2026-12-22', time: end.day?.closedAt }] }]);
    expect(sent([extraLine(), second(extraLine({}, extraTime({ part: 'WEEK', found: 240 })))], true)).toEqual(['/hr-extra/confirm', {
      items: [{ employeeId: 'e1', date: '2027-01-16', part: 'DAY', found: 120, minutes: 120 }, { employeeId: 'e9', date: '2027-01-16', part: 'WEEK', found: 240, minutes: 240 }], undecided: true,
    }]);
  });

  it('with more time than one line gets', () => {
    expect(manyRequest([correction()], true).timeoutMs).toBeGreaterThan(30_000);
  });
});

describe('the window for many', () => {
  it('says how many, what follows, and asks for a reason to say no', () => {
    const two = [correction(), correction({ id: 'r2' })];
    expect(manyWords(two, true)).toMatchObject({ title: 'Approve 2 requests?', label: 'Approve 2', follows: ['Then the times they ask for count, and the days are worked out again with them.'], warning: null, field: { label: 'Answer', required: false } });
    expect(manyWords(two, false)).toMatchObject({ title: 'Reject 2 requests?', field: { label: 'Reason', required: true } });
    expect(manyWords([checkOut(), checkOut()], true)).toMatchObject({ title: 'Confirm 2 check-outs?', field: null });
    expect(manyWords([extraLine(), extraLine()], true)).toMatchObject({ title: 'Confirm 2 lines of extra time?', field: null });
  });

  it('names check-ins and check-outs, and asks why somebody who was refused is accepted', () => {
    const out = checkIn({}, punch({ id: 'p7', kind: 'OUT', state: 'REFUSED' }));
    expect(manyWords([checkIn(), checkIn()], true)).toMatchObject({ title: 'Accept 2 check-ins?', field: null });
    expect(manyWords([checkIn(), out], true)).toMatchObject({ title: 'Accept 2 check-ins and check-outs?', field: { label: 'Reason', hint: 'Required. It stands in the change history.' } });
  });

  it('warns about results by hand, and says when managers have them', () => {
    const day = closed({ corrected: { times: null, result: { id: 'c1', reason: 'Seen', by: 'Meena', at: '2026-12-22T04:30:00Z', first: 'ABSENT', second: 'ABSENT' }, lookAgain: null } });
    expect(manyWords([correction({ day }), correction()], true).warning).toMatch(/^HR has set the result of some of these days\./);
    expect(manyWords([correction({ day }), correction()], false).warning).toBeNull();
    expect(manyWords([leave({ waitingFor: { as: 'MANAGER', name: 'Ravi', designation: null } }), leave()], true).follows.at(-1)).toBe('You decide in place of the managers who have them, and they are told.');
  });
});

describe('what became of many', () => {
  const lines = [correction(), correction({ id: 'r2', name: 'Ravi' }), correction({ id: 'r3' })];

  it('has the line of each answer, and says which were refused or still wait', () => {
    const answered = manyAnswered(lines, { results: [resultLine({ after: monthDay() }), resultLine({ ok: false, problem: 'Already decided by someone else.' }), resultLine({ after: monthDay({ waiting: true }) })] });
    const { title, notDone, refused, open } = manyOutcome(answered, true);
    expect([title, notDone]).toEqual(['2 of 3 requests approved', 'Not approved: 1']);
    expect(refused.map(({ line, problem }) => [line.name, problem])).toEqual([['Ravi', 'Already decided by someone else.']]);
    expect(open.map(({ line }) => line.id)).toEqual(['r3']);
  });

  it('takes a line without an answer as not done', () => {
    expect(manyOutcome(manyAnswered(lines, { results: [resultLine()] }), false)).toMatchObject({ title: '1 of 3 requests rejected', notDone: 'Not rejected: 2' });
    expect(manyOutcome(manyAnswered([extraLine(), extraLine()], { results: [resultLine(), resultLine()] }), true)).toMatchObject({ title: '2 lines of extra time confirmed', refused: [], open: [] });
  });
});
