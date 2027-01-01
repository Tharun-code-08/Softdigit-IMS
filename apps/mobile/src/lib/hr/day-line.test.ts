import { expect, it } from 'vitest';
import { at, closed, day, empty, night } from './attendance-fixtures';
import { dayLineOf } from './day-line';

it('shows the work on the line of the shift', () => {
  expect(dayLineOf(day({ checkIn: at('10:48'), checkOut: at('17:06') }))).toEqual({ starts: '09:00', ends: '18:00', checkIn: '10:48', end: '17:06', endLabel: 'Out', from: 20, to: 90 });
  // Before and after the shift it ends at the ends of the line.
  expect(dayLineOf(day())).toMatchObject({ from: 0, to: 100, end: '18:04' });
  expect(dayLineOf(closed())).toMatchObject({ end: '18:00', endLabel: 'Out', to: 100 });
});

it('goes on until now while somebody is at work, and over midnight', () => {
  const now = new Date(at('13:30'));
  expect(dayLineOf(day({ state: 'WORKING', checkIn: at('09:00'), checkOut: null }), now)).toMatchObject({ end: '13:30', endLabel: 'Now', from: 0, to: 50 });
  expect(dayLineOf(day({ shift: night, checkIn: at('21:00'), checkOut: at('01:30', '2026-12-24') }))).toMatchObject({ end: '01:30, 24 Dec', from: 0, to: 50 });
});

it('is not there without a shift, a check-in or an end', () => {
  expect([dayLineOf(day({ shift: null })), dayLineOf(day({ ...empty })), dayLineOf(day({ state: 'NOT_COMPLETE', checkOut: null, checkOutUntil: null }))]).toEqual([null, null, null]);
});
