import { describe, expect, it } from 'vitest';
import { asha, at, closed, day, empty, placedRow, punch, ravi } from './attendance-fixtures';
import { dayFile, groupChips, peopleShown, timesText } from './attendance-day';

const late = placedRow(asha, day({ lateMinutes: 12 }));
const missing = placedRow(ravi, day({ state: 'NOT_IN', ...empty }), 'NOT_IN', true);
const rows = [late, missing];
const chips = (...asked: Parameters<typeof groupChips>) => groupChips(...asked).map(({ label, count }) => [label, count]);

describe('the groups of a day', () => {
  it('say how many stand in each, and the rare ones only while somebody is in them', () => {
    expect(chips(rows, undefined)).toEqual([['All', 2], ['In', 1], ['Late', 1], ['Not in', 1], ['Starts later', 0], ['Off', 0], ['To look at', 1]]);
    expect(chips([...rows, placedRow(ravi, day(), 'ON_LEAVE')], undefined)).toContainEqual(['On leave', 1]);
  });

  it('keep the one that a link has chosen, also when it is empty', () => {
    expect(chips(rows, 'no-shift')).toContainEqual(['No shift', 0]);
  });

  it('have no numbers before the people are known', () => {
    expect(chips(undefined, undefined)).toEqual([['All', undefined], ['In', undefined], ['Late', undefined], ['Not in', undefined], ['Starts later', undefined], ['Off', undefined], ['To look at', undefined]]);
  });
});

it('the list has the people of a group whose name was typed', () => {
  const names = (asked: Parameters<typeof peopleShown>[1]) => peopleShown(rows, asked).map(({ name }) => name);
  expect(names({})).toEqual(['Asha Rao', 'Ravi']);
  expect(names({ group: 'late' })).toEqual(['Asha Rao']);
  expect(names({ search: ' RA ' })).toEqual(['Asha Rao', 'Ravi']);
  expect(names({ group: 'out', search: 'asha' })).toEqual([]);
});

it('says when somebody came and went, and nothing about who was not there', () => {
  const times = (patch: Parameters<typeof day>[0]) => timesText({ day: day(patch) });
  expect(times({})).toBe('In 08:58 · Out 18:04');
  expect(times({ state: 'WORKING', checkOut: null })).toBe('In 08:58 · Out: not yet');
  expect(times({ state: 'NOT_COMPLETE', checkOut: null, checkOutUntil: null })).toBe('In 08:58 · Out: none');
  expect(times({ checkIn: null })).toBe('In: none · Out 18:04');
  expect(times({ checkOut: at('06:05', '2026-12-24') })).toBe('In 08:58 · Out 06:05, 24 Dec');
  // The automatic end counts, also beside a check-out.
  expect(timesText({ day: closed() })).toBe('In 08:58 · Out 18:00');
  expect(times({ state: 'NOT_IN', ...empty })).toBeNull();
});

it('the file has a line for each person, with the marks that are no result', () => {
  const look = day({ lateMinutes: 12, waitingForHr: true, punches: [punch({ state: 'TO_CHECK', marks: ['OUTSIDE', 'SENT_LATER'] })] });
  const { name, content } = dayFile([placedRow(asha, look), missing], '2026-12-23');
  expect(name).toBe('attendance-2026-12-23.csv');
  expect(content.slice(1).split('\r\n').slice(1)).toEqual([
    'EMP-1,Asha Rao,Main shop,"General, 09:00 to 18:00",Present,08:58,18:04,,486,12,0,6,Yes,"Outside the shop, Sent later"',
    'EMP-2,Ravi,,"General, 09:00 to 18:00",Not in,,,,0,0,0,0,Yes,',
  ]);
});
