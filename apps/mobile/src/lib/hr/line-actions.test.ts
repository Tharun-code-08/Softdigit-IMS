import { describe, expect, it } from 'vitest';
import type { HrApprovalKind } from './approval-counts';
import { checkIn, checkOut, correction, dayOff, extraLine, holidayLine, holidayWork, leave, newPhone, notice, openDay, permission } from './approval-fixtures';
import type { HrApproval } from './approval-line';
import { at, closed, punch } from './attendance-fixtures';
import { extraAskOf } from './extra-steps';
import { isMainAction, lineActions, spokenLabel, websitePath } from './line-actions';

const labels = (line: HrApproval) => lineActions(line).actions.map(({ label }) => label);

describe('the buttons of a line', () => {
  it.each<[string, HrApproval, string[]]>([
    ['a correction', correction(), ['Reject', 'Approve']],
    ['leave', leave(), ['Reject', 'Approve']],
    ['permission', permission(), ['Reject', 'Approve']],
    ['a check-in', checkIn(), ['Reject', 'Accept']],
    ['a check-out that was closed automatically', checkOut(), ['Enter time', 'Confirm 18:00']],
    ['a check-out that was forgotten often', checkOut({ alone: 'FORGOTTEN_OFTEN' }), ['Enter time', 'Confirm 18:00']],
    ['extra time', extraLine(), ['Confirm extra time']],
    ['work on a holiday', holidayLine(), ['Double pay', 'Other day off']],
    ['work on a holiday without a day to give off', holidayLine({}, holidayWork({ otherDays: [] })), ['Double pay']],
    ['a day off for a holiday that was worked', holidayLine({}, dayOff({ problem: 'OTHER_DAY', waits: true })), ['Take back']],
    ['a day off without work on a holiday', holidayLine({}, dayOff({ problem: 'NO_WORK', waits: true })), ['Take back', 'Keep the free day']],
    ['a new phone', newPhone(), ['Sign out', 'Approve']],
  ])('%s', (_name, line, expected) => {
    expect(labels(line)).toEqual(expected);
  });

  it('a request about a day that is too old, or in a closed month, can only be rejected', () => {
    for (const line of [correction(), leave(), permission()]) {
      expect(labels({ ...line, alone: 'TOO_OLD' })).toEqual(['Reject']);
      expect(labels({ ...line, alone: 'MONTH_CLOSED' })).toEqual(['Reject']);
    }
  });

  it('permission gets no yes before it is known what it takes, and leave has a window that reads it', () => {
    expect(labels(permission({ permission: null }))).toEqual(['Reject']);
    expect(labels(leave({ leave: null }))).toEqual(['Reject', 'Approve']);
  });

  it('a check-in is accepted at once, and one that was refused only with a reason', () => {
    expect(lineActions(checkIn()).actions[1]).toEqual({ do: 'SEND', label: 'Accept' });
    expect(lineActions(checkIn({}, punch({ id: 'p7', state: 'REFUSED' }))).actions[1]).toEqual({ do: 'ANSWER', yes: true, label: 'Accept' });
  });

  it.each<[string, HrApproval]>([
    ['a day', openDay()],
    ['two times for the end of the work', checkOut({ alone: 'TWO_TIMES', day: closed({ date: '2026-12-22', closedAt: at('18:00', '2026-12-22'), checkOut: at('19:10', '2026-12-22') }) })],
    ['a check-out without the automatic time', checkOut({ day: null })],
    ['a check-in that is not in the day any more', checkIn({ punchId: 'gone' })],
    ['a day of a closed month', openDay({ kind: 'AFTER_LOCK' })],
  ])('%s is settled on the page of the day', (_name, line) => {
    expect(lineActions(line)).toEqual({ note: null, actions: [{ do: 'DAY', label: 'Open the day' }] });
  });

  it('who does not agree to the privacy notice gets another way of checking in, with their login', () => {
    expect(lineActions(notice())).toEqual({ note: null, actions: [{ do: 'LOGIN', label: 'Choose another way' }] });
  });

  it('only a kind of a newer server is settled on the website', () => {
    expect(labels(openDay({ kind: 'HOME_OFFICE' as HrApprovalKind }))).toEqual(['Open on the website']);
  });

  it('what only the Owner can decide has none, whatever it is', () => {
    for (const line of [correction(), checkIn(), checkOut(), leave(), newPhone(), notice()]) {
      expect(lineActions({ ...line, onlyOwner: true })).toEqual({ note: 'Waits for the Owner', actions: [] });
    }
    for (const line of [extraLine(), holidayLine()]) {
      expect(lineActions({ ...line, onlyOwner: true })).toEqual({ note: 'Your own: somebody else decides', actions: [] });
    }
  });

  it('there are none while the workspace is read-only', () => {
    expect(lineActions(correction(), { readOnly: true })).toEqual({ note: 'Your workspace is read-only, so this cannot be answered.', actions: [] });
  });

  it('a new phone can still be signed out then, and not approved', () => {
    expect(lineActions(newPhone(), { readOnly: true })).toEqual({
      note: 'Your workspace is read-only, so this phone cannot be approved.', actions: [{ do: 'PHONE', step: 'sign-out', label: 'Sign out' }],
    });
    expect(lineActions(newPhone({ onlyOwner: true }), { readOnly: true }).actions).toEqual([]);
  });
});

it('a button says whom it is about, and that only the phone is signed out', () => {
  const spoken = (line: HrApproval) => lineActions(line).actions.map((action) => spokenLabel(line, action));
  expect(spoken(newPhone())).toEqual(['Sign out the new phone of Asha Rao', 'Approve the new phone of Asha Rao']);
  expect(spoken(correction())).toEqual(['Reject: Asha Rao, Mon 21 Dec 2026', 'Approve: Asha Rao, Mon 21 Dec 2026']);
});

it('a line opens its day on the website, and one without a day the login of the person', () => {
  expect(websitePath(openDay())).toBe('/hr/approvals?open=e2:2026-12-20');
  expect(websitePath(notice())).toBe('/hr/employees/e2?tab=login');
});

it('only a yes is drawn as the main button, and neither double pay nor another day off', () => {
  const main = (line: HrApproval) => lineActions(line).actions.filter(isMainAction).map(({ label }) => label);
  expect([correction(), checkIn(), checkOut(), newPhone(), extraLine(), holidayLine(), openDay(), notice()].map(main)).toEqual([['Approve'], ['Accept'], ['Confirm 18:00'], ['Approve'], ['Confirm extra time'], [], [], []]);
});

it('the windows of extra time and of a holiday get the day they are about', () => {
  expect(extraAskOf(extraLine(), 'CONFIRM')).toMatchObject({ step: 'CONFIRM', line: { employeeId: 'e1', date: '2027-01-16', about: 'Asha Rao, Sat 16 Jan 2027' } });
  expect(extraAskOf(holidayLine(), 'OTHER_DAY')).toMatchObject({ step: 'OTHER_DAY', line: { date: '2027-01-14', about: 'Asha Rao, Thu 14 Jan 2027' } });
  expect([extraAskOf(holidayLine(), 'CONFIRM'), extraAskOf(extraLine(), 'TAKE_BACK')]).toEqual([null, null]);
});
