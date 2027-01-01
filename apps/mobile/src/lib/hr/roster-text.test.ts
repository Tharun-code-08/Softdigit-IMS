import { expect, it } from 'vitest';
import { ashaWeek, later, raviWeek, TODAY, usual } from './roster-fixtures';
import { dayText, nameToSearch, otherLinesText, otherUsualText, usualText, weekIn, weekText } from './roster-text';

it('the week in an address begins on its Monday, and anything that is no day gives this week', () => {
  expect(['2026-12-21', '2026-12-27', '2027-01-01', undefined, 'soon', '2026-02-31', '0002-01-01'].map((address) => weekIn(address, TODAY))).toEqual([
    '2026-12-21', '2026-12-21', '2026-12-28', '2026-12-21', '2026-12-21', '2026-12-21', '2026-12-21',
  ]);
});

it('one person is searched for by what the server can find of their name', () => {
  expect(['Asha Rao', ' Asha Rao ', 'Asha  Rao', 'Asha\tRao'].map(nameToSearch)).toEqual(['Asha Rao', 'Asha Rao', 'Asha', 'Asha']);
  expect(nameToSearch('a'.repeat(150))).toHaveLength(100);
});

it('a usual shift names its days off in the order of the week', () => {
  expect(usualText(usual)).toBe('General, Sunday off');
  expect(usualText(later)).toBe('Night, Saturday, Sunday off');
  expect(usualText({ ...usual, weeklyOffs: [] })).toBe('General, no weekly day off');
});

it('a day says what it is, and what is special about it', () => {
  expect(ashaWeek.days.map(dayText)).toEqual([
    'General, 09:00 to 18:00', 'General, 09:00 to 18:00', 'Night, 21:00 to 07:00, next day, set for this day only', 'Day off, set for this day only', 'Christmas', 'General, 09:00 to 18:00', 'Week off',
  ]);
  expect(raviWeek.days.slice(0, 2).map(dayText)).toEqual(['Does not work here', 'No shift']);
  expect(dayText(raviWeek.days[4])).toBe('General, 09:00 to 18:00, work on Christmas, set for this day only');
});

it('a week in one line puts days together that are the same', () => {
  expect(weekText(ashaWeek.days)).toBe('Mon to Tue: General, Wed: Night, Thu: Day off, Fri: Christmas, Sat: General, Sun: Week off');
  expect(weekText(raviWeek.days)).toBe('Tue to Thu: No shift, Fri: General, Sat to Sun: No shift');
  expect(weekText([])).toBe('');
  // Two days with the same shift and a day between them are two parts.
  expect(weekText([ashaWeek.days[0], ashaWeek.days[5]])).toBe('Mon: General, Sat: General');
});

it('a new line says what it does to the others', () => {
  expect(otherUsualText(ashaWeek, '2026-12-28')).toBe('Already set: from 4 Jan 2027 Night, Saturday, Sunday off. That stays.');
  expect(otherUsualText(ashaWeek, '2027-01-04')).toBe('This replaces the change already set for 4 Jan 2027: Night, Saturday, Sunday off.');
  expect(otherUsualText({ usual, coming: [] }, '2025-12-01')).toBe('From 1 Jan 2026 General, Sunday off stays. To replace it, choose that day.');
  expect(otherUsualText({ usual: null, coming: [] }, '2026-12-28')).toBe('');
  const textOf = ({ name }: { from: string; name: string }) => name;
  expect(otherLinesText({ from: '2026-12-10', name: 'B' }, [], '2026-12-01', textOf, [{ from: '2026-12-01', name: 'A' }])).toBe('This replaces the line of 1 Dec 2026: A. From 10 Dec 2026 B stays. To replace it, choose that day.');
  expect(otherLinesText({ from: '2026-12-10', name: 'B' }, [], '2026-11-20', textOf, [{ from: '2026-12-01', name: 'A' }])).toBe('From 1 Dec 2026 A stays. From 10 Dec 2026 B stays. To replace one, choose its day.');
});
