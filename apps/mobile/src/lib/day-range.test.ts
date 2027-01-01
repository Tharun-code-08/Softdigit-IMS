import { expect, it } from 'vitest';
import { isBackwards, rangeText } from './day-range';

it('says which days are shown', () => {
  expect(rangeText({})).toBeUndefined();
  expect(rangeText({ from: '2027-01-01' })).toBe('From 1 Jan 2027');
  expect(rangeText({ to: '2027-01-31' })).toBe('Until 31 Jan 2027');
  expect(rangeText({ from: '2026-12-30', to: '2027-01-02' })).toBe('30 Dec 2026 to 2 Jan 2027');
  expect(rangeText({ from: '2027-01-02', to: '2027-01-02' })).toBe('2 Jan 2027');
});

it('knows days that stand the wrong way round', () => {
  expect([isBackwards({ from: '2027-01-02', to: '2027-01-01' }), isBackwards({ from: '2027-01-01', to: '2027-01-01' }), isBackwards({ from: '2027-01-01' })]).toEqual([true, false, false]);
});
