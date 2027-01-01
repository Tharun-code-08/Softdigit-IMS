import { describe, expect, it } from 'vitest';
import { decideRequest, outcomeOf, type HrRequest } from './answer-request';
import { extraTime } from './approval-fixtures';
import { at } from './attendance-fixtures';
import { confirmExtraRequest, correctRequest, holidayWorkRequest, keepClosedDayRequest, keepCorrectionRequest, keepDayRequest, recordLeaveRequest, takeBackChoiceRequest, takeLeaveBackRequest, undoRequest } from './day-requests';

const DAY = { employeeId: 'e1', date: '2026-12-22' };
/** As it goes over the line: what is undefined is left out. */
const sent = ({ method, path, body, params }: HrRequest) => JSON.parse(JSON.stringify([`${method ?? 'POST'} ${path}`, body ?? null, ...(params ? [params] : [])]));

describe('a correction by hand', () => {
  const change = { kind: 'TIMES', checkOut: '18:05' } as const;
  it('asks first what it would change, and then saves that with the reason and the day as it was seen', () => {
    const preview = correctRequest(DAY, change);
    expect(sent(preview)).toEqual(['POST /attendance/corrections', { days: [DAY], change, preview: true }]);
    expect(preview.preview).toBe(true);
    const save = correctRequest({ ...DAY, name: 'Asha Rao' } as typeof DAY, change, { seen: 'abc', reason: 'By the camera' });
    expect(sent(save)).toEqual(['POST /attendance/corrections', { days: [{ ...DAY, seen: 'abc' }], change, reason: 'By the camera', preview: false }]);
    expect(save.preview).toBeUndefined();
  });

  it('can be undone, or kept for the day as it is now', () => {
    expect(sent(undoRequest('c1'))).toEqual(['DELETE /attendance/corrections/c1', null]);
    expect(sent(keepCorrectionRequest('c1', 'abc'))).toEqual(['POST /attendance/corrections/c1/keep', { seen: 'abc' }]);
  });
});

it('a day is kept as it is, also one of a closed month', () => {
  expect(sent(keepDayRequest(DAY, 'abc', 'Shop was closed'))).toEqual(['POST /attendance/people/e1/2026-12-22/keep', { seen: 'abc', reason: 'Shop was closed' }]);
  expect(sent(keepClosedDayRequest(DAY, 'Sent late'))).toEqual(['POST /hr-months/days/keep', { ...DAY, reason: 'Sent late' }]);
});

it('a check-in with a decision is decided again only from its day', () => {
  expect(sent(decideRequest(['p1'], false, { undecided: false, reason: 'Not there' }))).toEqual(['POST /attendance/punches/decide', { ids: ['p1'], verdict: 'REJECTED', undecided: false, reason: 'Not there' }]);
});

it('one day of leave is taken back with the version that was read, and leave is recorded once', () => {
  expect(sent(takeLeaveBackRequest('l1', { version: 3, date: '2026-12-22', reason: 'Came to work' }))).toEqual(['POST /hr-leave/requests/l1/take-out', { version: 3, dates: ['2026-12-22'], reason: 'Came to work' }]);
  const entry = { employeeIds: ['e1'], typeId: 'casual', from: '2026-12-22', to: '2026-12-22', part: 'WHOLE', as: 'RECORDED' } as const;
  const asked = { ...entry, employeeIds: [...entry.employeeIds] };
  expect(sent(recordLeaveRequest(asked))).toEqual(['POST /hr-leave/requests', { ...asked, preview: true }]);
  expect(sent(recordLeaveRequest(asked, { key: 'k1', reason: 'Called in sick' }))).toEqual(['POST /hr-leave/requests', { ...asked, key: 'k1', reason: 'Called in sick', preview: false }]);
});

describe('extra time and work on a holiday', () => {
  it('less than was found goes with a reason, and what is confirmed already can be changed', () => {
    const confirmed = { minutes: 120, reason: null, by: 'Meena', at: at('10:00') };
    expect(sent(confirmExtraRequest([{ employeeId: 'e1', extra: extraTime(), minutes: 60, reason: 'Only chatted' }]))).toEqual(['POST /hr-extra/confirm', { items: [{ employeeId: 'e1', date: '2027-01-16', part: 'DAY', found: 120, minutes: 60, reason: 'Only chatted' }], undecided: true }]);
    expect(confirmExtraRequest([{ employeeId: 'e1', extra: extraTime({ confirmed }), minutes: 60 }]).body).toMatchObject({ undecided: false });
  });

  it('a choice is entered with who made it, and taken back with or without the free day', () => {
    expect(sent(holidayWorkRequest(DAY, { choice: 'DOUBLE_PAY', madeBy: 'NONE_MADE' }))).toEqual(['POST /hr-extra/holiday-work', { items: [{ ...DAY, choice: 'DOUBLE_PAY', madeBy: 'NONE_MADE' }] }]);
    expect(sent(takeBackChoiceRequest('h1', true))).toEqual(['DELETE /hr-extra/holiday-work/h1', null, { keepDayOff: true }]);
    expect(sent(takeBackChoiceRequest('h1', false))).toEqual(['DELETE /hr-extra/holiday-work/h1', null]);
  });
});

it('an answer for all of it at once is done when it came, and every other one only when its line says so', () => {
  expect(outcomeOf(undoRequest('c1'), { ok: true }).problem).toBeNull();
  expect(outcomeOf(decideRequest(['p1'], true, { undecided: true }), { ok: true }).problem).toBe('That was not possible. Try again.');
});
