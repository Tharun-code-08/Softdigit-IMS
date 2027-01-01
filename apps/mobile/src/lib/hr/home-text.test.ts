import { describe, expect, it } from 'vitest';
import type { HomeRun, OpenDebt } from './home-types';
import { debtText, greeting, hrChangedText, lateText, missingText, namesText, notStartedText, runText, sinceText } from './home-text';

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

it('says what somebody owes, and why no run takes it', () => {
  const debt: OpenDebt = { id: 'd1', kind: 'ADVANCE', month: null, part: null, givenOn: '2026-12-03', left: '2870.45', employee: { id: 'e1', name: 'Asha Rao' }, lastDay: '2026-12-11' };
  expect(debtText(debt)).toBe('Advance of 3 Dec 2026: ₹2,870.45 left. Last working day 11 December 2026.');
  expect(debtText({ ...debt, lastDay: null })).toBe('Advance of 3 Dec 2026: ₹2,870.45 left. No month that is still to be paid takes a cut of it.');
  expect(debtText({ ...debt, kind: 'OVERPAID', month: '2026-11', givenOn: null, left: '600.00' })).toBe('Overpaid in November 2026: ₹600 left. Last working day 11 December 2026.');
  expect(debtText({ ...debt, kind: 'OTHER', part: 'Damage', month: '2027-01', givenOn: null, lastDay: null })).toBe('Damage, left from January 2027: ₹2,870.45 left. No month that is still to be paid takes it.');
});

it('names people, and says how many more there are', () => {
  const people = [{ id: 'e1', name: 'Asha' }, { id: 'e2', name: 'Bala' }];
  expect([namesText({ count: 2, people }), namesText({ count: 22, people })]).toEqual(['Asha, Bala', 'Asha, Bala and 20 more']);
});

it('says why a run is late', () => {
  const run = { month: '2027-01', since: null };
  expect(lateText({ ...run, since: '2027-02-01T05:12:00Z' })).toBe('Approved 1 Feb 2027, 10:42, and not paid yet');
  expect(lateText({ ...run, due: '2027-02-05', open: 2, held: 1 })).toBe('2 people are not paid yet. 1 salary is held. Due on 5 Feb 2027.');
  expect(lateText({ ...run, due: null, open: 0, held: 0 })).toBe('Nobody can be paid by it yet.');
});

it('counts one and many', () => {
  expect([missingText(1), missingText(4)]).toEqual(['1 thing is missing in the setup list', '4 things are missing in the setup list']);
  expect([notStartedText(1), notStartedText(4)]).toEqual(['1 person works in a shop without attendance.', '4 people work in shops without attendance.']);
});
