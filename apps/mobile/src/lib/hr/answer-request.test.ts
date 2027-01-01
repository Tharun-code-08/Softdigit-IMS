import { describe, expect, it } from 'vitest';
import { answeredOf, answerRequest, confirmEndRequest, phoneRequest } from './answer-request';
import { checkIn, checkOut, correction, leave, newPhone, permission } from './approval-fixtures';
import { monthDay, resultLine } from './attendance-fixtures';

/** As it goes over the line: what is undefined is left out. */
const sent = (request: { path: string; body?: object }) => [request.path, JSON.parse(JSON.stringify(request.body ?? null))];

describe('what is sent', () => {
  it('for a correction', () => {
    expect(sent(answerRequest(correction(), true))).toEqual(['/hr-approvals/corrections/decide', { ids: ['r1'], decision: 'APPROVED' }]);
    expect(sent(answerRequest(correction(), false, { written: 'Not at work' }))).toEqual(['/hr-approvals/corrections/decide', { ids: ['r1'], decision: 'REJECTED', comment: 'Not at work' }]);
  });

  it('for leave and permission: a yes with what was on screen, a no without it', () => {
    const path = '/hr-approvals/requests/decide';
    const seen = { days: 2, unpaidDays: 0 };
    expect(sent(answerRequest(leave(), true, { seen }))).toEqual([path, { requests: [{ id: 'l1', seen }], decision: 'APPROVED' }]);
    expect(sent(answerRequest(leave(), false, { seen, written: 'Stock count' }))).toEqual([path, { requests: [{ id: 'l1' }], decision: 'REJECTED', comment: 'Stock count' }]);
    expect(sent(answerRequest(permission(), true))).toEqual([path, { requests: [{ id: 'm1', seen: { minutes: 150, unpaidMinutes: 30 } }], decision: 'APPROVED' }]);
    expect(sent(answerRequest(permission(), false, { written: 'No' }))).toEqual([path, { requests: [{ id: 'm1' }], decision: 'REJECTED', comment: 'No' }]);
  });

  it('for a check-in, always as one that nobody had decided about', () => {
    const path = '/attendance/punches/decide';
    expect(sent(answerRequest(checkIn(), true))).toEqual([path, { ids: ['p7'], verdict: 'ACCEPTED', undecided: true }]);
    expect(sent(answerRequest(checkIn(), false, { written: 'Not at the shop' }))).toEqual([path, { ids: ['p7'], verdict: 'REJECTED', undecided: true, reason: 'Not at the shop' }]);
  });

  it('for the automatic end of a day and for a phone', () => {
    const line = checkOut();
    expect(sent(confirmEndRequest(line))).toEqual(['/attendance/ends/confirm', { days: [{ employeeId: 'e2', date: '2026-12-22', time: line.day?.closedAt }] }]);
    expect(sent(phoneRequest(newPhone(), 'sign-out'))).toEqual(['/staff-logins/e1/phones/ph1/sign-out', null]);
  });
});

describe('what came of it', () => {
  it('is done only when the line says so', () => {
    expect(answeredOf({ results: [resultLine()] }).problem).toBeNull();
    expect(answeredOf({ results: [resultLine({ ok: false, problem: 'Already decided by someone else.' })] }).problem).toBe('Already decided by someone else.');
    for (const nothing of [{ results: [resultLine({ ok: false })] }, { results: [] }, {}, null]) expect(answeredOf(nothing).problem).toBe('That was not possible. Try again.');
  });

  it('has the day before and after a correction', () => {
    const [before, after] = [monthDay({ waiting: true }), monthDay()];
    expect(answeredOf({ results: [resultLine({ before, after })] })).toEqual({ problem: null, before, after });
  });
});
