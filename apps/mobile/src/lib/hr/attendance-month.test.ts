import { describe, expect, it } from 'vitest';
import { asha, monthDay, monthRow, onLeave, ravi } from './attendance-fixtures';
import { chosenOf, chosenText, dateOfAll, daysToChoose, firstDayToChange, isEmptyDay, marksIn, marksOf, mayChooseDays, monthDays, monthFile, monthIn, monthText, toggleDays, weeksOf, withoutDays, workingDays, type ClosingMonth } from './attendance-month';

const TODAY = '2026-12-23';
const allDay = { first: onLeave(), second: onLeave() };
const numbers = (days: readonly { date: string }[]) => days.map(({ date }) => Number(date.slice(8)));

it('the page is about a month that has begun', () => {
  expect(['2026-11', '2026-12', '2027-01', undefined].map((month) => monthIn(month, TODAY))).toEqual(['2026-11', '2026-12', '2026-12', '2026-12']);
  expect([monthDays('2026-12'), monthDays('2028-02').last]).toEqual([{ first: '2026-12-01', last: '2026-12-31' }, '2028-02-29']);
});

describe('the calendar', () => {
  const weeks = (month: string) => weeksOf(monthRow(asha, month).days).map((week) => week.map((day) => day && Number(day.date.slice(8))));

  it('has whole weeks from Monday on', () => {
    const december = weeks('2026-12');
    expect(december).toHaveLength(5);
    expect(december[0]).toEqual([null, 1, 2, 3, 4, 5, 6]);
    expect(december[4]).toEqual([28, 29, 30, 31, null, null, null]);
    // Begins on a Monday and ends on a Sunday.
    expect(weeks('2027-02')).toEqual([0, 7, 14, 21].map((before) => [1, 2, 3, 4, 5, 6, 7].map((day) => before + day)));
    expect(weeksOf([])).toEqual([]);
  });

  it('marks each day with its result, and a late one as late', () => {
    expect(marksOf(monthDay())).toEqual(['present']);
    expect(marksOf(monthDay({ lateMinutes: 5 }))).toEqual(['late']);
    expect(marksOf(monthDay({ lateMinutes: 5, second: 'ABSENT' }))).toEqual(['present', 'absent']);
  });

  it('says what the marks mean that stand in it, without the days that have none', () => {
    const { days } = monthRow(asha, '2026-12', { 2: { first: 'ABSENT', second: 'ABSENT' }, 5: { lateMinutes: 10 }, 28: { leave: allDay } });
    expect(marksIn(days)).toEqual(['present', 'absent', 'late', 'leave']);
    // Leave shows also on a day to come.
    expect([days[22], days[27], days[28]].map(isEmptyDay)).toEqual([false, false, true]);
  });
});

it('a row says how often somebody was away or late', () => {
  expect(monthText({ absent: 1.5, late: 2, leave: 1, unpaidLeave: 0.5, waiting: 3 })).toBe('1.5 absent, 2 late, 1 on leave, 0.5 on unpaid leave, 3 to look at');
  expect(monthText({ absent: 0, late: 0, waiting: 0 })).toBe('0 absent, 0 late');
});

describe('choosing days', () => {
  const row = monthRow(asha, '2026-12', { 6: { state: 'FREE', kind: 'OFF', first: 'OFF', second: 'OFF' }, 7: { holiday: 'Festival' }, 8: { leave: { first: onLeave(), second: null } } });
  const other = monthRow(ravi, '2026-12');

  it('takes all working days of a person up to today, without days off, holidays and leave', () => {
    expect(numbers(workingDays(row))).toEqual([1, 2, 3, 4, 5, ...Array.from({ length: 15 }, (_, index) => index + 9)]);
  });

  it('takes a day off one by one, and never a day still to come', () => {
    expect(daysToChoose(row, [row.days[5]])).toEqual([{ employeeId: 'e1', name: 'Asha Rao', date: '2026-12-06' }]);
    expect(daysToChoose(row, [row.days[23]])).toEqual([]);
  });

  it('takes one date of everybody who works then', () => {
    const people = (date: string) => dateOfAll([row, other], date).map(({ name }) => name);
    expect([people('2026-12-04'), people('2026-12-06'), people('2026-12-24')]).toEqual([['Asha Rao', 'Ravi'], ['Ravi'], []]);
  });

  it('chooses all of them, and none when all are chosen already', () => {
    const [first, second] = workingDays(row);
    const one = toggleDays(new Map(), [first]);
    expect(numbers([...one.values()])).toEqual([1]);
    const both = toggleDays(one, [first, second]);
    expect(numbers([...both.values()])).toEqual([1, 2]);
    expect(toggleDays(both, [first, second]).size).toBe(0);
    // Where it began stays as it was.
    expect(one.size).toBe(1);
  });

  it('tells people with the same day apart, and leaves out what was saved', () => {
    const chosen = toggleDays(new Map(), dateOfAll([row, other], '2026-12-04'));
    expect([chosenOf(row, chosen), chosenOf(other, chosen)]).toEqual([1, 1]);
    expect([...withoutDays(chosen, [{ employeeId: 'e1', date: '2026-12-04' }]).values()].map(({ name }) => name)).toEqual(['Ravi']);
  });

  it('says how many are chosen, or how to choose', () => {
    expect([chosenText(1), chosenText(12)]).toEqual(['1 day chosen', '12 days chosen']);
    expect(chosenText(0)).toMatch(/^Choose days/);
  });
});

describe('the months that can be changed', () => {
  const closing = (patch: Partial<ClosingMonth>): ClosingMonth => ({ month: '2026-11', status: 'LOCKED', notClosed: null, ...patch });
  const may = (month: string, one?: ClosingMonth) => mayChooseDays({ month, today: TODAY, closing: one });

  it('are this one and the last', () => expect([may('2026-12'), may('2026-11'), may('2026-10')]).toEqual([true, true, false]));

  it('are all that are still open where months are closed, and a closed one only while somebody has open days in it', () => {
    expect(may('2026-10', closing({ status: 'OPEN' }))).toBe(true);
    expect([may('2026-11', closing({})), may('2026-11', closing({ status: 'PAID' }))]).toEqual([false, false]);
    expect([may('2026-11', closing({ notClosed: 'Ravi' })), may('2026-10', closing({ notClosed: 'Ravi' }))]).toEqual([true, false]);
  });

  it('begin with last month, or with an older one that still waits to be closed', () => {
    expect([firstDayToChange(TODAY), firstDayToChange(TODAY, [])]).toEqual(['2026-11-01', '2026-11-01']);
    const [dec, nov, oct, sep] = ['2026-12', '2026-11', '2026-10', '2026-09'].map((month) => closing({ month, status: 'OPEN' }));
    expect(firstDayToChange(TODAY, [dec, nov, oct, { ...sep, status: 'PAID' }])).toBe('2026-10-01');
    // Last month stays open to changes that no closed day hinders.
    expect(firstDayToChange(TODAY, [dec, { ...nov, status: 'LOCKED' }])).toBe('2026-11-01');
  });
});

it('the file has a column for each day, and leave only where the company has it', () => {
  const rows = [monthRow(asha, '2027-02', {}, '2027-02-28')];
  const { name, content } = monthFile(rows, '2027-02', true);
  expect(name).toBe('attendance-2027-02.csv');
  const [head, row] = content.slice(1).split('\r\n');
  const days = Array.from({ length: 28 }, (_, index) => index + 1).join(',');
  expect(head).toBe(`Employee number,Name,Shop,${days},Late,Absent,On leave,Unpaid leave,Waiting for HR`);
  expect(row).toMatch(/^EMP-1,Asha Rao,Main shop,"Present, in 08:58, out 18:04, worked 8 h 6 min",/);
  expect(row).toMatch(/,1,0\.5,,,0$/);
  expect(monthFile(rows, '2027-02', false).content).toContain(`${days},Late,Absent,Waiting for HR`);
});
