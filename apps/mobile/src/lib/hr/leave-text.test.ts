import { describe, expect, it } from 'vitest';
import { countText, datesText, deciderText, notCountedText, periodText, takenText } from './leave-text';
import type { LeaveCount } from './leave-types';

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
