import { describe, expect, it } from 'vitest';
import type { HomeRun } from '@/hooks/use-hr-home';
import { greeting, hrChangedText, missingText, notStartedText, runText, sinceText } from './home-text';

const run = (patch: Partial<HomeRun> = {}): HomeRun => ({ month: '2026-12', status: 'REVIEW', people: 24, net: '410000.00', before: { month: '2026-11', people: 1, net: '12000.00' }, ...patch });

describe('the greeting', () => {
  it.each([['00:10', 'Good morning, Asha'], ['11:59', 'Good morning, Asha'], ['12:00', 'Good afternoon, Asha'], ['17:00', 'Good evening, Asha']])('at %s', (time, words) => {
    expect(greeting('Asha Rao', time)).toBe(words);
  });
  it('does without a name', () => expect(greeting(' ', '09:00')).toBe('Good morning'));
});

describe('the newest payroll run', () => {
  it('says how it differs from the run before', () => {
    expect(runText(run())).toBe('24 people, ₹4,10,000 net. ₹12,000 more than November, 1 person more.');
  });
  it.each<[Partial<NonNullable<HomeRun['before']>>, string]>([
    [{ people: -2, net: '-250.50' }, '₹250.50 less than November, 2 people fewer.'],
    [{ people: 0, net: '0.00' }, 'The same net pay as in November, the same number of people.'],
    // January looks back into another year.
    [{ month: '2025-12' }, '₹12,000 more than December 2025, 1 person more.'],
  ])('with %j', (before, words) => {
    expect(runText(run({ before: { month: '2026-11', people: 1, net: '12000.00', ...before } }))).toBe(`24 people, ₹4,10,000 net. ${words}`);
  });
  it('is not compared when there is nothing before it, and has no zero while the payslips are not made', () => {
    expect(runText(run({ people: 1, before: null }))).toBe('1 person, ₹4,10,000 net.');
    expect(runText(run({ people: null, net: null, before: null }))).toBe('The payslips are not made yet.');
  });
});

it('says since when it looks', () => {
  const at = '2026-12-01T05:12:00Z';
  expect(sinceText({ at, day: '2026-12-01', month: '2026-11' })).toBe('Since the payroll of November 2026 was approved, 1 Dec 2026, 10:42.');
  expect(sinceText({ at, day: '2026-12-01', month: null })).toBe('In the last 30 days. No payroll run has been approved yet.');
});

it.each([
  ['SHIFT_TIMES_CHANGED', 'Morning', 'Times of a shift changed: Morning'],
  ['SETTING_SET', 'NEW_PHONE', 'Setting changed: New phone'],
  ['SETTING_SET', 'CORRECTION_DAYS', 'Setting changed: Days to ask for a correction'],
  ['HOLIDAY_REMOVED', null, 'Holiday removed'],
])('says that %s happened to %s', (action, thing, words) => {
  expect(hrChangedText({ id: 'h1', action, thing, by: 'Meera', at: '2026-12-01T05:12:00Z' })).toBe(words);
});

it('counts one and many', () => {
  expect([missingText(1), missingText(4)]).toEqual(['1 thing is missing in the setup list', '4 things are missing in the setup list']);
  expect([notStartedText(1), notStartedText(4)]).toEqual(['1 person works in a shop without attendance.', '4 people work in shops without attendance.']);
});
