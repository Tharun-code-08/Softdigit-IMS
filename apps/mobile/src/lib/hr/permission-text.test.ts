import { expect, it } from 'vitest';
import { countText, minutesText, permissionStepText, permissionText, timesText } from './permission-text';
import type { PermissionCount, PermissionStep } from './permission-types';

const count = (patch: Partial<PermissionCount> = {}): PermissionCount => ({ minutes: 120, used: 0, usedAfter: 1, perMonth: 2, longestMinutes: 120, over: null, ...patch });
const step: PermissionStep = { kind: 'RECORDED', at: '2026-12-14T05:00:00Z', by: 'Meena', as: null, inPlaceOf: null, comment: null, days: null, before: null };

it('says when, how long and how much of it is unpaid', () => {
  expect(timesText({ date: '2026-12-16', from: '16:00', to: '18:00' })).toBe('Wed 16 Dec 2026, 16:00 to 18:00');
  expect([minutesText(120, 0), minutesText(150, 30), minutesText(120, 120)]).toEqual(['2 h', '2 h 30 min, 30 minutes unpaid', '2 h, unpaid']);
  expect(permissionText(count({ minutes: 150, over: { why: 'TOO_LONG', minutes: 30 } }))).toBe('2 h 30 min, 30 minutes unpaid');
});

it('says what it would take, and which limit it is above', () => {
  expect(countText(count())).toBe('2 h. Number 1 of the month, of 2.');
  expect(countText(count({ minutes: 150, over: { why: 'TOO_LONG', minutes: 30 } }))).toBe('2 h 30 min. Number 1 of the month, of 2. 30 minutes above the longest time of 2 h, and so unpaid.');
  expect(countText(count({ usedAfter: 3, over: { why: 'MONTH_USED', minutes: 120 } }))).toBe('2 h. Number 3 of the month, of 2. The month has only 2, so all of it is unpaid.');
});

it('says what happened to it', () => {
  expect([permissionStepText(step), permissionStepText({ ...step, kind: 'RECOUNTED' })]).toEqual(['Recorded', 'Paid now, because another one of the month was cancelled']);
});
