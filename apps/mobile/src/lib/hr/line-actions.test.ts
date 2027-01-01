import { describe, expect, it } from 'vitest';
import type { HrApprovalKind } from './approval-counts';
import { checkIn, checkOut, correction, extraLine, holidayLine, leave, newPhone, notice, openDay, permission } from './approval-fixtures';
import type { HrApproval } from './approval-line';
import { at, closed, punch } from './attendance-fixtures';
import { lineActions, spokenLabel, websitePath } from './line-actions';

const labels = (line: HrApproval) => lineActions(line).actions.map(({ label }) => label);
const ONLY_WEBSITE = ['Open on the website'];

describe('the buttons of a line', () => {
  it.each<[string, HrApproval, string[]]>([
    ['a correction', correction(), ['Reject', 'Approve']],
    ['leave', leave(), ['Reject', 'Approve']],
    ['permission', permission(), ['Reject', 'Approve']],
    ['a check-in', checkIn(), ['Reject', 'Accept']],
    ['a check-out that was closed automatically', checkOut(), ['Open on the website', 'Confirm 18:00']],
    ['a check-out that was forgotten often', checkOut({ alone: 'FORGOTTEN_OFTEN' }), ['Open on the website', 'Confirm 18:00']],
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
    ['extra time', extraLine()],
    ['work on a holiday', holidayLine()],
    ['a day of a closed month', openDay({ kind: 'AFTER_LOCK' })],
    ['the privacy notice', notice()],
    ['a kind of a newer server', openDay({ kind: 'HOME_OFFICE' as HrApprovalKind })],
  ])('%s is settled on the website', (_name, line) => {
    expect(labels(line)).toEqual(ONLY_WEBSITE);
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
