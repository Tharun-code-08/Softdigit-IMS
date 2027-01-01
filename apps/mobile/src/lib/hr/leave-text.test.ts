import { describe, expect, it } from 'vitest';
import { awayText, beforeStartText, countText, datesText, deciderText, isDays, leaveDays, lineText, listedBy, listedDays, mayBeHalf, notCountedText, numberOf, openDays, openingText, periodText, signed, stepBy, stepText, takenText, yearText } from './leave-text';
import type { LeaveCount, LeaveStep, LeaveType } from './leave-types';

const count = (patch: Partial<LeaveCount> = {}): LeaveCount => ({ days: 6, unpaidDays: 0, balance: { now: 12, after: 6 }, nextYear: null, notCounted: [], ...patch });
const CASUAL = { type: 'Casual leave', from: '2026-12-24', yearStart: 1 };

describe('the words of a leave', () => {
  it.each([
    [{ from: '2026-12-24', to: '2026-12-31' }, '24 to 31 Dec 2026'],
    [{ from: '2026-11-30', to: '2026-12-02' }, '30 Nov to 2 Dec 2026'],
    [{ from: '2026-12-28', to: '2027-01-05' }, '28 Dec 2026 to 5 Jan 2027'],
    [{ from: '2027-01-04', to: '2027-01-04', part: 'FIRST' as const }, '4 Jan 2027, first half'],
  ])('%o is "%s"', (period, text) => {
    expect(periodText(period)).toBe(text);
  });

  it('puts days one after the other together', () => {
    expect(datesText(['2027-01-09', '2026-12-31', '2027-01-04', '2027-01-05', '2027-01-06'])).toBe('31 Dec 2026, 4 to 6 Jan 2027, 9 Jan 2027');
  });

  it('says how much of it is unpaid', () => {
    expect([[6, 1.5], [2, 2], [0.5, 0], [1, 0]].map(([days, unpaidDays]) => takenText({ days, unpaidDays }))).toEqual(['6 days, 1.5 unpaid', '2 days, unpaid', '0.5 days', '1 day']);
  });

  it('names who decides, also when their login is gone', () => {
    expect(deciderText({ as: 'MANAGER', name: 'Ravi', designation: null })).toBe('Ravi, manager');
    expect(deciderText({ as: 'OWNER', name: null, designation: null })).toBe('A former user, Owner');
  });
});

describe('what a leave takes', () => {
  it('has the days, the balance, and the days that take none', () => {
    const notCounted: LeaveCount['notCounted'] = [{ date: '2026-12-25', why: 'HOLIDAY', name: 'Christmas' }, { date: '2026-12-27', why: 'OFF', name: null }];
    expect(countText(count({ unpaidDays: 1.5, balance: { now: 4.5, after: 0 }, notCounted }), CASUAL)).toBe('6 days, 1.5 of them unpaid. Casual leave: 4.5 now, 0 after. Not counted: 25 Dec (Christmas), 27 Dec (day off).');
  });

  it('names the next leave year when some of it lies there', () => {
    const nextYear = { now: 12, after: 9 };
    expect(countText(count({ nextYear }), CASUAL)).toBe('6 days. Casual leave: 12 now, 6 after. 2027: 12 now, 9 after.');
    expect(countText(count({ nextYear }), { ...CASUAL, from: '2027-03-29', yearStart: 4 })).toContain('April 2027 to March 2028: 12 now, 9 after.');
  });

  it('has no balance for days that are not counted', () => {
    expect(countText(count({ days: 2, unpaidDays: 2, balance: null }), CASUAL)).toBe('2 days, all unpaid.');
  });

  it('does not name every Sunday of long leave', () => {
    expect(notCountedText(Array.from({ length: 26 }, (_, index) => ({ date: `2027-01-${index + 1}`, why: 'OFF', name: null })))).toBe('26 days off and holidays');
  });
});

describe('what happened to a leave', () => {
  const step = (patch: Partial<LeaveStep>): LeaveStep => ({ kind: 'APPROVED', at: '2026-12-22T05:00:00Z', by: 'Meena', as: 'HR', inPlaceOf: null, comment: null, days: null, before: null, ...patch });

  it('says it in words, with in whose place somebody decided', () => {
    expect([step({ inPlaceOf: 'Ravi' }), step({ kind: 'MOVED', by: null, days: 2 }), step({ kind: 'MOVED', as: null }), step({ kind: 'TURNED_BLUE' })].map(stepText)).toEqual([
      'Approved in place of Ravi', 'No answer for 2 days: HR has it now', 'Somebody else has it now', 'Changed',
    ]);
  });

  it('says who did it, also when that was the person or nobody', () => {
    const by = (patch: Partial<LeaveStep>) => stepBy(step(patch), 'Asha Rao');
    expect([by({}), by({ as: null }), by({ kind: 'SENT', by: null }), by({ kind: 'MOVED', by: null }), by({ by: null })]).toEqual(['Meena, HR', 'Meena', 'Asha Rao', 'By the system', 'A former user']);
  });
});

it('tells the days of a leave, and which half is paid', () => {
  const half = (date: string, one: 'FIRST' | 'SECOND', paid: boolean) => ({ date, half: one, paid });
  expect(leaveDays({ halves: [half('2026-12-28', 'FIRST', true), half('2026-12-28', 'SECOND', true), half('2026-12-29', 'SECOND', false), half('2026-12-29', 'FIRST', true), half('2026-12-30', 'SECOND', false)] })).toEqual([
    { date: '2026-12-28', text: 'Paid' }, { date: '2026-12-29', text: 'First half paid, second half unpaid' }, { date: '2026-12-30', text: 'Second half, unpaid' },
  ]);
});

it('only a single day can be half, by the rules of the type on that day', () => {
  const type: LeaveType = { id: 'casual', name: 'Casual leave', shortName: 'Casual', archived: false, versions: [{ validFrom: '2027-01-01', halfDays: false }, { validFrom: null, halfDays: true }] };
  const on = (from: string, to = from) => mayBeHalf({ from, to }, type);
  expect([on('2026-12-23'), on('2027-01-04'), on('2026-12-23', '2026-12-24'), mayBeHalf({ from: '2026-12-23', to: '2026-12-23' }, undefined)]).toEqual([true, false, false, false]);
});

it('a line of the list says what it takes, and who has it or decided', () => {
  const row = { status: 'APPROVED', days: 2, unpaidDays: 0.5 } as const;
  expect([listedDays(row), listedDays({ ...row, status: 'CANCELLED' })]).toEqual(['2 days, 0.5 unpaid', null]);
  expect([listedBy({ by: 'Meena', waitingFor: null }), listedBy({ by: null, waitingFor: null }), listedBy({ by: null, waitingFor: { as: 'MANAGER', name: 'Ravi', designation: null } })]).toEqual(['Meena', 'A former user', 'Waits for Ravi, manager']);
});

it('only days that are open can be taken out, and of the own leave only those to come', () => {
  const halves = ['2026-10-31', '2026-11-02', '2026-12-24'].flatMap((date) => (['FIRST', 'SECOND'] as const).map((half) => ({ date, half, paid: true })));
  expect(openDays({ halves, firstOpenDay: '2026-11-01' }, null)).toEqual(['2026-11-02', '2026-12-24']);
  expect(openDays({ halves, firstOpenDay: '2026-11-01' }, '2026-12-23')).toEqual(['2026-12-24']);
  expect(openDays({ halves, firstOpenDay: '2026-11-01' }, '2026-12-24')).toEqual([]);
});

describe('a balance', () => {
  it('names its lines, and what comes over from one leave year to the next', () => {
    expect([lineText({ kind: 'TAKEN', day: '2027-01-04' }), lineText({ kind: 'CARRIED_OVER', day: '2027-01-01' }), lineText({ kind: 'CARRIED_OVER', day: '2026-12-31' })]).toEqual(['Taken', 'From last year', 'Into the next leave year']);
    expect([signed(2), signed(-0.5), signed(0)]).toEqual(['+2', '-0.5', '0']);
    expect([yearText(2027, 1), yearText(2027, 4)]).toEqual(['2027', 'April 2027 to March 2028']);
  });

  it('says what the opening balance is', () => {
    expect(openingText('Asha Rao', '2027-01-01', 1)).toBe('What Asha Rao has left at the start of 1 Jan 2027, before the days given on that day. Without the days of 2027.');
    expect(openingText('Asha Rao', '2027-02-01', 1)).toBe('What Asha Rao has left at the start of 1 Feb 2027, before the days given on that day.');
    expect(beforeStartText('2027-02-01')).toBe('Leave starts on 1 Feb 2027. The numbers are those of that day.');
  });

  it('takes a number of days as people type it', () => {
    expect([' 7.5 ', '.5', '2', '', 'two', '-1', '1,5'].map(numberOf)).toEqual([7.5, 0.5, 2, null, null, null, null]);
    expect([0, 365, 0.25].every(isDays)).toBe(true);
    expect([366, 0.125, null].some(isDays)).toBe(false);
  });
});

it('the list for the wall never says which leave it is', () => {
  expect([awayText({ why: 'LEAVE', part: 'SECOND' }), awayText({ why: 'HOLIDAY', part: 'WHOLE' }), awayText({ why: 'OFF', part: 'WHOLE' })]).toEqual(['Leave, second half', 'Holiday', 'Day off']);
});
