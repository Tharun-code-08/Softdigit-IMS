import { describe, expect, it } from 'vitest';
import { leaveDetail, permissionDetail } from './approval-fixtures';
import { aboutLeave, aboutPermission, daysToTakeOut, hasSingleDays, oneYearAfter, whyLeaveIsFixed, whyPermissionIsFixed, withFirstDay } from './leave-changes';
import { OWN_LEAVE } from './leave-text';

const half = (date: string, one: 'FIRST' | 'SECOND') => ({ date, half: one, paid: true });
const whole = (date: string) => [half(date, 'FIRST'), half(date, 'SECOND')];
const approved = leaveDetail({ status: 'APPROVED', canChange: true, halves: [...whole('2026-12-28'), ...whole('2026-12-29'), half('2026-12-30', 'SECOND')] });

it('says which leave or permission a window is about', () => {
  expect(aboutLeave(approved)).toBe('Asha Rao. Casual leave, 28 to 30 Dec 2026');
  expect(aboutPermission(permissionDetail())).toBe('Asha Rao, Thu 24 Dec 2026, 16:00 to 18:30');
});

describe('what cannot change', () => {
  it('of somebody else, only days that are too old', () => {
    expect(whyLeaveIsFixed(approved, false)).toBeNull();
    expect(whyLeaveIsFixed({ ...approved, from: '2026-10-30' }, false)).toBe('Days before 1 Nov 2026 can no longer change.');
  });

  it('of the own leave, the days up to today', () => {
    expect([whyLeaveIsFixed(approved, true), whyLeaveIsFixed({ ...approved, canChange: false }, true)]).toEqual([OWN_LEAVE, OWN_LEAVE]);
  });

  it('is said only of approved leave', () => {
    for (const status of ['WAITING', 'REJECTED', 'CANCELLED'] as const) expect(whyLeaveIsFixed({ ...approved, status, canChange: false }, true)).toBeNull();
  });

  it('of permission: an old day, and the own record', () => {
    const one = permissionDetail({ status: 'APPROVED', canChange: false });
    expect(whyPermissionIsFixed({ ...one, date: '2026-10-30' }, '2026-12-24')).toBe('Days before 1 Nov 2026 can no longer change.');
    expect(whyPermissionIsFixed(one, '2026-12-24')).toBe('You cannot change this day. Only the Owner changes something on their own record.');
    expect([whyPermissionIsFixed({ ...one, canChange: true }, '2026-12-24'), whyPermissionIsFixed({ ...one, status: 'WAITING' }, '2026-12-24')]).toEqual([null, null]);
  });
});

describe('the days to take out', () => {
  it('have their half, and leave out those that stay as they are', () => {
    expect(daysToTakeOut(approved, null)).toEqual({ all: 3, days: [{ date: '2026-12-28', text: 'Mon 28 Dec 2026' }, { date: '2026-12-29', text: 'Tue 29 Dec 2026' }, { date: '2026-12-30', text: 'Wed 30 Dec 2026, second half' }] });
    expect(daysToTakeOut({ ...approved, firstOpenDay: '2026-12-29' }, null).days).toHaveLength(2);
    // Of the own leave only days after today.
    expect(daysToTakeOut(approved, '2026-12-29')).toMatchObject({ all: 3, days: [{ date: '2026-12-30' }] });
  });

  it('are offered only when some day stays', () => {
    expect([hasSingleDays(approved, null), hasSingleDays({ ...approved, halves: whole('2026-12-28') }, null), hasSingleDays(approved, '2026-12-31')]).toEqual([true, false, false]);
  });
});

it('another first day keeps the last day that was chosen', () => {
  const day = { from: '2027-01-04', to: '2027-01-04' };
  expect(withFirstDay(day, '2027-01-06', false)).toEqual({ from: '2027-01-06', to: '2027-01-06' });
  expect(withFirstDay(day, '2027-01-02', false)).toEqual({ from: '2027-01-02', to: '2027-01-02' });
  // A stored one stays, also when it was the first day too.
  expect(withFirstDay(day, '2027-01-02', true)).toEqual({ from: '2027-01-02', to: '2027-01-04' });
  expect(withFirstDay({ from: '2027-01-04', to: '2027-01-08' }, '2027-01-06', false)).toEqual({ from: '2027-01-06', to: '2027-01-08' });
  expect(withFirstDay({ from: '2027-01-04', to: '2027-01-08' }, '2027-01-11', true)).toEqual({ from: '2027-01-11', to: '2027-01-11' });
  expect(oneYearAfter('2026-12-23')).toBe('2027-12-23');
});
