import { describe, expect, it } from 'vitest';
import { asha, at, day, monthDay, ravi } from './attendance-fixtures';
import type { MonthDay, Person } from './attendance-types';
import {
  dayLines, dayMarks, dayMissingText, daysBehind, daysColumns, isSamePeriod, isSearched, joinerFacts, joinerText, JOINERS_COLUMNS, lastMonth, notStartedText, peopleColumns, periodIn, periodProblem, periodText, personFacts, personText,
  reportFile, thisMonth,
} from './report-text';
import type { DayLine, JoinerLeaverLine, PersonLine } from './report-types';
import { sortRows } from './sort-rows';

const TODAY = '2026-12-23';
const totals = { present: 15, absent: 0, leave: 0, unpaidLeave: 0, off: 3, holiday: 1, open: 2, late: 0, lateMinutes: 0, workedMinutes: 7290, closed: 0, waiting: 0 };
const ashaLine: PersonLine = { ...asha, ...totals, present: 13.5, absent: 1.5, late: 2, lateMinutes: 82, closed: 1, waiting: 4 };
const raviLine: PersonLine = { ...ravi, ...totals };
const dayLine = (person: Person, date: string, patch: Partial<MonthDay> = {}): DayLine => ({ ...person, day: { ...monthDay({ date, ...patch }), shift: day().shift } });

describe('the period', () => {
  it('is this month up to today, until an address says something else', () => {
    expect(periodIn({}, TODAY)).toEqual({ from: '2026-12-01', to: TODAY });
    expect(periodIn({ from: '2026-11-01', to: '2026-11-30' }, TODAY)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    // No day after today has anything to report.
    expect(periodIn({ from: '2026-12-20', to: '2026-12-31' }, TODAY)).toEqual({ from: '2026-12-20', to: TODAY });
    expect([thisMonth('2027-01-01'), lastMonth('2027-01-01')]).toEqual([{ from: '2027-01-01', to: '2027-01-01' }, { from: '2026-12-01', to: '2026-12-31' }]);
    expect(isSamePeriod(thisMonth(TODAY), periodIn({}, TODAY))).toBe(true);
  });

  it('is at most 92 days, and not the wrong way round', () => {
    expect(periodProblem({ from: '2026-09-01', to: '2026-12-01' })).toBeNull();
    expect(periodProblem({ from: '2026-08-31', to: '2026-12-01' })).toBe('Choose at most 92 days.');
    expect(periodProblem({ from: '2026-12-02', to: '2026-12-01' })).toBe('The last day cannot be before the first one.');
  });

  it('has words', () => {
    expect([periodText({ from: '2026-11-01', to: '2026-11-30' }), periodText({ from: TODAY, to: TODAY })]).toEqual(['1 Nov 2026 to 30 Nov 2026', 'Wed 23 Dec 2026']);
  });
});

it('the search takes a part of the name or of the employee number, as the file of the server does', () => {
  expect(['asha', ' RAO ', 'emp-1', ''].every((typed) => isSearched(asha, typed))).toBe(true);
  expect(isSearched(asha, 'emp-2')).toBe(false);
});

describe('the attendance report', () => {
  const lines = [ashaLine, raviLine];

  it('has every number of a person, and leave only when somebody has some', () => {
    expect(personFacts(ashaLine, lines).map(({ label, value }) => `${label}: ${value}`)).toEqual([
      'Present: 13.5', 'Absent: 1.5', 'Days off: 3', 'Holidays: 1', 'No result yet: 2', 'Late: 2, 1 h 22 min', 'Worked: 121 h 30 min', 'Closed automatically: 1', 'Waiting for HR: 4',
    ]);
    const withLeave = [ashaLine, { ...raviLine, unpaidLeave: 0.5 }];
    expect(personFacts(ashaLine, withLeave).map(({ label }) => label).slice(0, 4)).toEqual(['Present', 'Absent', 'Unpaid leave', 'Days off']);
    expect(peopleColumns(lines).map(({ key }) => key)).not.toContain('leave');
  });

  it('says in the folded row what matters most, and the number it is sorted by', () => {
    expect(personText(ashaLine)).toBe('13.5 present, 1.5 absent, 2 late');
    expect(personText(ashaLine, 'absent')).toBe('13.5 present, 1.5 absent, 2 late');
    expect(personText(raviLine, 'workedMinutes')).toBe('15 present, 0 absent, 0 late\nWorked: 121 h 30 min');
  });

  it('sorts by any of its numbers, the most first', () => {
    const sorted = (by: string, isTurned = false) => sortRows(lines, peopleColumns(lines), { by, isTurned }).map(({ name }) => name);
    expect([sorted('present'), sorted('present', true), sorted('name', true)]).toEqual([['Ravi', 'Asha Rao'], ['Asha Rao', 'Ravi'], ['Ravi', 'Asha Rao']]);
  });

  it('leads from a number to the days behind it', () => {
    expect(daysBehind(ashaLine)).toEqual([{ report: 'absent', label: 'Days absent', about: 'Asha Rao: 1.5 days absent' }, { report: 'late', label: 'Days late', about: 'Asha Rao: late on 2 days' }]);
    expect(daysBehind(raviLine)).toEqual([]);
  });
});

describe('the late and the absent days', () => {
  const late = dayLine(asha, '2026-12-02', { lateMinutes: 22, checkIn: at('09:22', '2026-12-02'), checkOut: null, closedAt: at('18:00', '2026-12-02'), waiting: true });
  const half = dayLine(ravi, '2026-12-07', { second: 'ABSENT', corrected: true });
  const whole = dayLine(asha, '2026-12-03', { first: 'ABSENT', second: 'ABSENT', checkIn: null, checkOut: null, workedMinutes: 0 });

  it('say the day, the shift and the times', () => {
    expect(dayLines(late)).toEqual(['Wed 2 Dec 2026', 'General, 09:00 to 18:00', 'In 09:22 · Out 18:00']);
    expect(dayLines(whole)[2]).toBe('In: none · Out: none');
    expect([late, half, whole].map(dayMarks)).toEqual([['for-hr', 'closed'], ['corrected'], []]);
  });

  it('are sorted by how long or how much', () => {
    const dates = (lines: DayLine[], by: string, report: 'late' | 'absent') => sortRows(lines, daysColumns(report), { by, isTurned: false }).map((line) => line.day.date);
    expect(dates([half, whole], 'absent', 'absent')).toEqual(['2026-12-03', '2026-12-07']);
    expect(dates([late, dayLine(ravi, '2026-12-09', { lateMinutes: 60 })], 'late', 'late')).toEqual(['2026-12-09', '2026-12-02']);
    expect(dates([half, whole], 'date', 'absent')).toEqual(['2026-12-03', '2026-12-07']);
    expect(daysColumns('late').map(({ label }) => label)).not.toContain('Days absent');
  });
});

it('joiners and leavers have the job of the day they joined or left', () => {
  const joined: JoinerLeaverLine = { ...asha, step: 'JOINED', day: '2026-12-01', department: { id: 'd1', name: 'Sales' }, employmentType: 'FULL_TIME', leaving: null };
  const left: JoinerLeaverLine = { ...ravi, step: 'LEFT', day: '2026-12-10', department: null, employmentType: 'CONTRACT', leaving: 'RESIGNED' };
  expect([joined, left].map(joinerText)).toEqual(['Joined: Tue 1 Dec 2026', 'Left: Thu 10 Dec 2026, Resigned']);
  expect([joined, left].map((line) => joinerFacts(line).map(({ value }) => value))).toEqual([['Sales', 'Cashier', 'Full time'], ['None', 'None', 'Contract']]);
  expect(sortRows([joined, left], JOINERS_COLUMNS, { by: 'step', isTurned: true }).map(({ step }) => step)).toEqual(['LEFT', 'JOINED']);
});

it('who is not in a report is said in words', () => {
  expect([0, 1, 2].map((notStarted) => notStartedText({ notStarted }))).toEqual([
    '', '1 person is not in this report, because attendance has not started for them in this period.', '2 people are not in this report, because attendance has not started for them in this period.',
  ]);
  expect(dayMissingText({ noJoiningDay: 0, noLastDay: 0 })).toBe('');
  expect(dayMissingText({ noJoiningDay: 2, noLastDay: 1 })).toBe('2 people in the company have no joining day, so this report cannot show when they joined. 1 person left without a last day, so this report cannot show when they left.');
});

it('the file has the period, the shop and the people of the page', () => {
  const asked = { from: '2026-11-01', to: '2026-11-30', shopId: 's1' };
  expect(reportFile('late', asked, ' asha ', 'pdf')).toEqual({
    method: 'POST', path: '/attendance/reports/late/file', body: { ...asked, search: 'asha', format: 'pdf' }, name: 'late-2026-11-01-to-2026-11-30.pdf',
  });
  expect(reportFile('joiners-and-leavers', { ...asked, shopId: undefined }, '', 'xlsx')).toEqual({
    method: 'POST', path: '/payroll/reports/joiners-and-leavers/file', body: { from: '2026-11-01', to: '2026-11-30', format: 'xlsx' }, name: 'joiners-and-leavers-2026-11-01-to-2026-11-30.xlsx',
  });
});
