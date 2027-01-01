import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { dayOff, MONDAY, rosterDay, shift, SUNDAY, version } from './roster-fixtures';
import { someDaysHints, usualShiftHints, weekHints } from './roster-hints';
import type { RosterDay, Shift } from './roster-types';

const eight = shift('eight', 'Eight');
const longer = shift('longer', 'Longer', { workMinutes: 481 });
/** Eight hours, and nine from 4 January on. */
const growing: Shift = { ...eight, id: 'growing', versions: [version({ id: 'g2', validFrom: '2027-01-04', state: 'COMING', workMinutes: 540 }), ...eight.versions] };

const week = (...given: (Shift | null)[]): RosterDay[] => given.map((one, index) => (one ? rosterDay(index, { shift: { id: one.id, name: one.name, starts: '09:00', ends: '18:00' } }) : dayOff(index)));
const some = (given: Shift, from: string, to: string, around: RosterDay[] = []) => someDaysHints({ shift: given, from, to, around, shifts: [eight, longer] });

// The same cases as the website's roster-hints.test.
describe('one week', () => {
  it.each([
    [1, 48 * 60, []],
    [1, 48 * 60 + 1, ['OVER_48_HOURS']],
    [0, 48 * 60, ['NO_DAY_OFF']],
    [0, 49 * 60, ['NO_DAY_OFF', 'OVER_48_HOURS']],
  ])('%i days off and %i minutes of work: %j', (daysOff, minutes, hints) => {
    expect(weekHints({ daysOff, minutes })).toEqual(hints);
  });
});

it('a usual shift counts the days off, and the times that hold on its first day', () => {
  expect(usualShiftHints(eight, [0], MONDAY)).toEqual([]);
  expect(usualShiftHints(longer, [0], MONDAY)).toEqual(['OVER_48_HOURS']);
  expect(usualShiftHints(longer, [0, 6], MONDAY)).toEqual([]);
  // A day off is missing, also before a shift is chosen.
  expect(usualShiftHints(undefined, [], MONDAY)).toEqual(['NO_DAY_OFF']);
  expect([usualShiftHints(growing, [0], '2027-01-03'), usualShiftHints(growing, [0], '2027-01-04')]).toEqual([[], ['OVER_48_HOURS']]);
});

describe('a shift on some days', () => {
  it('knows only these days when nothing else is known', () => {
    expect(some(eight, MONDAY, '2026-12-26')).toEqual([]);
    expect(some(eight, MONDAY, SUNDAY)).toEqual(['NO_DAY_OFF', 'OVER_48_HOURS']);
  });

  it('looks at each week from Monday to Sunday, not at seven days in a row', () => {
    expect(some(eight, '2026-12-23', '2026-12-29')).toEqual([]);
  });

  it('adds the other days of the week that the roster has', () => {
    const sixDays = week(eight, eight, eight, eight, eight, eight, null);
    expect(some(eight, SUNDAY, SUNDAY, sixDays)).toEqual(['NO_DAY_OFF', 'OVER_48_HOURS']);
    expect(some(eight, MONDAY, MONDAY, sixDays)).toEqual([]);
    expect(some(longer, MONDAY, MONDAY, sixDays)).toEqual(['OVER_48_HOURS']);
  });

  it('counts no work on days on which the person does not work here', () => {
    const leaves = [...week(eight, eight, eight), ...[3, 4, 5, 6].map((index) => rosterDay(index, { kind: 'NOT_WORKING', shift: null }))];
    expect(some(eight, MONDAY, SUNDAY, leaves)).toEqual([]);
  });

  it('counts the times of each day by themselves', () => {
    expect(some(growing, '2026-12-28', addDays('2026-12-28', 5))).toEqual([]);
    expect(some(growing, '2027-01-04', '2027-01-09')).toEqual(['OVER_48_HOURS']);
  });
});
