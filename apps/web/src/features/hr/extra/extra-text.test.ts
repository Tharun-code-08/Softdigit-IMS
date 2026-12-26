import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decided, extraLine, holidayLine, correction } from '../approvals/approval-fixtures';
import { decidedDetails, detailsOf, lineName } from '../approvals/approval-text';
import { changeText } from '../history/history-text';
import { dayOff, extraTime, holidayWork } from './extra-fixtures';
import { extraDecided, extraDetails } from './extra-text';

// Monday, 18 January 2027, 11:30 in the company.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-18T06:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

describe('what waits', () => {
  it('extra time says how much, of what, and what is unusual about it', () => {
    expect(detailsOf(extraLine())).toEqual(['Extra time of the day: 2 h', 'Worked on this day: 10 h', 'Worked in the week, 10 to 16 Jan: 52 h']);
    expect(detailsOf(extraLine({}, extraTime({ part: 'WEEK', found: 240, weekMinutes: 3_480, warnings: ['WEEK_TOO_LONG', 'UNDER_18'] })))).toEqual([
      'Extra time of the week: 4 h', 'Worked in the week, 10 to 16 Jan: 58 h', 'Warning: More than 57 h of work in this week.', 'Warning: Under 18 on this day, and should not work extra time.',
    ]);
  });

  it('says that the week still goes on, until its Saturday is over', () => {
    vi.setSystemTime(new Date('2027-01-16T06:00:00Z'));
    const line = extraLine({}, extraTime({ date: '2027-01-11', weekMinutes: 2_400 }));
    expect(detailsOf(line).at(-1)).toBe('Worked in the week, 10 to 16 Jan: 40 h so far');
    vi.setSystemTime(new Date('2027-01-17T06:00:00Z'));
    expect(detailsOf(line).at(-1)).toBe('Worked in the week, 10 to 16 Jan: 40 h');
  });

  it('tells extra time of the day and of the week apart by name', () => {
    expect(lineName(extraLine())).toBe('Asha Rao, Sat 16 Jan 2027, extra time of the day');
    expect(lineName(extraLine({}, extraTime({ part: 'WEEK' })))).toBe('Asha Rao, Sat 16 Jan 2027, extra time of the week');
    expect(lineName(holidayLine())).toBe('Asha Rao, Thu 14 Jan 2027');
  });

  it('work on a holiday says what was chosen, and why it waits again', () => {
    expect(detailsOf(holidayLine())).toEqual(['Pongal, worked 10 h', 'Nobody has entered a choice yet: double pay, or another day off.']);
    expect(detailsOf(holidayLine({}, holidayWork({ otherDays: [] }))).at(-1)).toBe('No day within 3 days before or after can be given off.');
    expect(detailsOf(holidayLine({}, dayOff({ problem: 'OTHER_DAY', waits: true })))).toEqual([
      'Pongal, worked 10 h', 'Other day off: Fri 15 Jan 2027', 'The other day was worked, or is no day off for this holiday any more. Take the choice back, then choose again.',
    ]);
    expect(detailsOf(holidayLine({}, dayOff({ holiday: null, workedMinutes: 0, problem: 'NO_WORK', waits: true })))[0]).toBe('No holiday any more, no work counts');
  });

  it('leaves every other line alone, also from a server that does not know these', () => {
    expect(extraDetails(correction())).toBeNull();
    expect(extraDecided(decided())).toBeNull();
  });
});

describe('what was decided', () => {
  const of = { request: null, date: '2027-01-16' };
  it('extra time says how much of what was found, with the reason', () => {
    const extra = { part: 'WEEK' as const, found: 240, minutes: 240 };
    expect(decidedDetails(decided({ ...of, kind: 'EXTRA_TIME', decision: 'CONFIRMED', extra }))).toEqual(['Extra time of the week: 4 h confirmed']);
    expect(decidedDetails(decided({ ...of, kind: 'EXTRA_TIME', decision: 'CONFIRMED', extra: { ...extra, minutes: 0 }, comment: 'Only chatted' }))).toEqual(['Extra time of the week: 0 minutes of 4 h confirmed', '“Only chatted”']);
  });

  it('work on a holiday says the day off, and who chose', () => {
    expect(decidedDetails(decided({ ...of, kind: 'HOLIDAY_WORK', decision: 'OTHER_DAY', holidayWork: { otherDay: '2027-01-15', madeBy: 'PERSON' } }))).toEqual(['Day off: Fri 15 Jan 2027', 'Chosen by the person']);
    expect(decidedDetails(decided({ ...of, kind: 'HOLIDAY_WORK', decision: 'DOUBLE_PAY', holidayWork: { otherDay: null, madeBy: 'NONE_MADE' } }))).toEqual(['The person did not choose']);
  });
});

it('the history has words for each field', () => {
  const change = (field: string, from: string | null, to: string | null) => changeText({ field, from, to }, 'EXTRA_TIME_CONFIRMED');
  expect([
    change('part', null, 'WEEK'), change('found', null, '240'), change('minutes', '240', '90'), change('minutes', null, '0'), change('choice', 'OTHER_DAY', null),
    change('madeBy', null, 'NONE_MADE'), change('otherDay', '2027-01-15', null), change('dayOff', null, 'KEPT'),
  ]).toEqual([
    'Extra time: Of the week', 'Found: 4 h', 'Confirmed: 4 h → 1 h 30 min', 'Confirmed: 0 minutes', 'Choice: Other day off → empty',
    'Who chose: The person did not choose', 'Other day off: 15 Jan 2027 → empty', 'The free day: Stays free in the roster',
  ]);
});
