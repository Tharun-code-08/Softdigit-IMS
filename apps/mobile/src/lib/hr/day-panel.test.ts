import { describe, expect, it } from 'vitest';
import { at, day, onLeave } from './attendance-fixtures';
import type { Corrected } from './attendance-types';
import { leavesOf, minutesRows, missedPart, toKeep, whyFixed } from './day-panel';

const times = { id: 'c1', reason: 'Forgot', by: 'Meena', at: at('19:00'), checkIn: at('09:00'), checkOut: null, request: null };
const result = { id: 'c2', reason: 'Seen', by: 'Meena', at: at('20:00'), first: 'PRESENT', second: 'PRESENT' } as const;
const corrected = (patch: Partial<Corrected>): Corrected => ({ times: null, result: null, lookAgain: 'DAY_CHANGED', ...patch });

it('keeps the correction that was made last, or the result when the times came after it', () => {
  const kept = (patch: Partial<Corrected>) => toKeep(corrected(patch))?.id;
  expect([kept({ times }), kept({ result }), kept({ times, result }), kept({ times: { ...times, at: at('21:00') }, result }), kept({})]).toEqual(['c1', 'c2', 'c2', 'c1', undefined]);
  expect(kept({ times: { ...times, at: at('21:00') }, result, lookAgain: 'TIMES_AFTER_RESULT' })).toBe('c2');
  expect(toKeep(null)).toBeNull();
});

describe('the leave of a day', () => {
  it('stands once, and by its half only when there are two', () => {
    const [one, other] = [onLeave(), onLeave({ requestId: 'r2' })];
    expect(leavesOf({ leave: { first: one, second: one } })).toEqual([{ requestId: 'r1', part: 'WHOLE' }]);
    expect(leavesOf({ leave: { first: null, second: other } })).toEqual([{ requestId: 'r2', part: 'WHOLE' }]);
    expect(leavesOf({ leave: { first: one, second: other } })).toEqual([{ requestId: 'r1', part: 'FIRST' }, { requestId: 'r2', part: 'SECOND' }]);
    expect(leavesOf({ leave: null })).toEqual([]);
  });

  it('is marked for the half that somebody missed', () => {
    expect([missedPart({ first: 'ABSENT', second: 'ABSENT' }), missedPart({ first: 'ABSENT', second: 'PRESENT' }), missedPart({ first: 'PRESENT', second: 'ABSENT' }), missedPart({ first: null, second: null })]).toEqual(['WHOLE', 'FIRST', 'SECOND', 'WHOLE']);
  });
});

it('says why a day cannot change, and only the minutes that there are', () => {
  expect(whyFixed('2026-10-31', '2026-12-23')).toMatch(/^This day is too old to change\./);
  expect(whyFixed('2026-11-01', '2026-12-23')).toMatch(/^You cannot change this day\./);
  const one = day({ lateMinutes: 22, permissionMinutes: 30 });
  expect([minutesRows(one, false), minutesRows(one, true)]).toEqual([[['Permission used', 30], ['Late', 22], ['Extra time', 6]], [['Permission used', 30], ['Late', 22]]]);
});
