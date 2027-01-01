import { expect, it } from 'vitest';
import { countText, halfDayText, listedText, minutesText, permissionStepText, permissionText, previewText, timesText, wrongTimes } from './permission-text';
import type { HalfDay, PermissionCount, PermissionPreview, PermissionStep } from './permission-types';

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

it('the line of a month says what it takes, or who has it', () => {
  const ravi = { as: 'MANAGER', name: 'Ravi', designation: null } as const;
  expect([listedText({ status: 'APPROVED', count: count(), waitingFor: null }), listedText({ status: 'WAITING', count: count(), waitingFor: ravi }), listedText({ status: 'REJECTED', count: count(), waitingFor: null })]).toEqual(['2 h', 'Waits for Ravi, manager', undefined]);
});

it('before it is entered it names who decides about the choice that is made', () => {
  const halfDay: HalfDay = { typeId: 'casual', shortName: 'Casual', left: 4.5, part: 'SECOND', unpaidDays: 0, decides: { as: 'HR', name: 'Meena', designation: null } };
  const entry: PermissionPreview = { ...count({ minutes: 150 }), over: { why: 'TOO_LONG', minutes: 30, halfDay }, decides: { as: 'MANAGER', name: 'Ravi', designation: null } };
  expect(previewText(entry, 'UNPAID')).toMatch(/ Ravi, manager decides\.$/);
  expect(previewText(entry, 'HALF_DAY_LEAVE')).toMatch(/ Meena, HR decides\.$/);
  expect(previewText({ ...entry, over: null, decides: null }, 'HALF_DAY_LEAVE')).toBe('2 h 30 min. Number 1 of the month, of 2.');
  expect(halfDayText(halfDay)).toBe('Half a day of Casual, the second half. 4.5 days left now.');
  expect(halfDayText({ ...halfDay, left: null, part: 'FIRST', unpaidDays: 0.5 })).toBe('Half a day of Casual, the first half. The balance does not cover it, so it is unpaid.');
});

it('asks for times as a clock shows them', () => {
  expect(wrongTimes({ from: '16:00', to: '18:30' })).toEqual({});
  expect(wrongTimes({ from: '', to: '24:00' })).toEqual({ from: 'Use a time like 16:30.', to: 'Use a time like 16:30.' });
});
