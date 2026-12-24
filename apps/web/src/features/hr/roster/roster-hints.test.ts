import { describe, expect, it } from 'vitest';
import type { Shift } from '@/hooks/use-hr-setup';
import type { RosterDay } from '@/hooks/use-roster';
import { addDays } from '../data/dates';
import { someDaysHints, usualShiftHints, weekHints } from './roster-hints';

const version = { starts: '09:00', ends: '18:00', restFrom: '13:00', restTo: '14:00', graceMinutes: 0, overnight: false, warnings: [] };
const shiftOf = (id: string, workMinutes: number): Shift => ({ id, name: id, archived: false, versions: [{ ...version, id: `${id}-1`, validFrom: null, state: 'CURRENT', workMinutes }] });
const eight = shiftOf('eight', 480);
const longer = shiftOf('longer', 481);
/** Eight hours, and nine from 4 January on. */
const growing: Shift = { ...eight, id: 'growing', versions: [{ ...version, id: 'g2', validFrom: '2027-01-04', state: 'COMING', workMinutes: 540 }, ...eight.versions] };

const MONDAY = '2026-12-21';
const SUNDAY = '2026-12-27';
const day = (date: string, shift: Shift | null): RosterDay => ({ date, kind: shift ? 'SHIFT' : 'OFF', shift: shift && { id: shift.id, name: shift.name, starts: '09:00', ends: '18:00' }, holiday: null, changed: false });
const week = (...given: (Shift | null)[]) => given.map((shift, index) => day(addDays(MONDAY, index), shift));
const some = (shift: Shift, from: string, to: string, around: RosterDay[] = []) => someDaysHints({ shift, from, to, around, shifts: [eight, longer] });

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

describe('a usual shift', () => {
  it('has no hint with six days of 8 hours, exactly 48', () => expect(usualShiftHints(eight, [0], MONDAY)).toEqual([]));
  it('has one with a single minute more a day', () => expect(usualShiftHints(longer, [0], MONDAY)).toEqual(['OVER_48_HOURS']));
  it('counts every day off', () => expect(usualShiftHints(longer, [0, 6], MONDAY)).toEqual([]));
  it('says that a day off is missing before a shift is chosen', () => expect(usualShiftHints(undefined, [], MONDAY)).toEqual(['NO_DAY_OFF']));
  it('takes the times that hold on its first day', () => {
    expect(usualShiftHints(growing, [0], '2027-01-03')).toEqual([]);
    expect(usualShiftHints(growing, [0], '2027-01-04')).toEqual(['OVER_48_HOURS']);
  });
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
    const leaves = week(eight, eight, eight).concat([3, 4, 5, 6].map((index) => ({ ...day(addDays(MONDAY, index), null), kind: 'NOT_WORKING' })));
    expect(some(eight, MONDAY, SUNDAY, leaves)).toEqual([]);
  });

  it('counts the times of each day by themselves', () => {
    expect(some(growing, '2026-12-28', '2027-01-02')).toEqual([]);
    expect(some(growing, '2027-01-04', '2027-01-09')).toEqual(['OVER_48_HOURS']);
  });
});
