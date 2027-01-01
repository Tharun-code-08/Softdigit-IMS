import { describe, expect, it } from 'vitest';
import { dayToStart, errorFields, formOf, isSameRules, kindsToAdd, namesWrong, NEW_RULES, openFields, rulesOf, withRules, type RulesForm } from './leave-form';
import { EARNED, leaveType, version } from './leave-type-fixtures';
import type { LeaveKind, LeaveRules } from './leave-types';

const sent = (kind: LeaveKind, patch: Partial<RulesForm> = {}) => rulesOf(kind, { ...formOf(EARNED), ...patch }).rules;
const wrong = (kind: LeaveKind, patch: Partial<RulesForm>) => rulesOf(kind, { ...formOf(EARNED), ...patch }).wrong;

describe('what is sent for a leave type', () => {
  it('is the rules as they are when nobody touched them', () => {
    expect(sent('EARNED')).toEqual(EARNED);
    const some: LeaveRules = { ...EARNED, carryOver: null, days: 0.5, forWhom: ['INTERN'], onlyHr: true, joining: 'MONTHS_LEFT' };
    expect(rulesOf('OTHER', formOf(some)).rules).toEqual(some);
  });

  it('is what the kind fixes, whatever was typed before for another kind', () => {
    const typed: Partial<RulesForm> = { credit: 'YEARLY', days: '12', afterMonths: 6, noLimit: false, carryOver: '30', onlyHr: false };
    expect(sent('DAY_OFF_OWED', typed)).toMatchObject({ credit: 'NONE', days: 0, afterMonths: 0, carryOver: null });
    expect(sent('MATERNITY', typed)).toMatchObject({ credit: 'NONE', days: 0, afterMonths: 0, carryOver: 0, onlyHr: true });
    expect(sent('UNPAID', { ...typed, noLimit: true })).toMatchObject({ credit: 'NONE', days: 0, afterMonths: 0, carryOver: 0, onlyHr: false });
    expect(sent('OTHER', { ...typed, credit: 'NONE' })).toMatchObject({ credit: 'NONE', days: 0, afterMonths: 0, carryOver: 30 });
  });

  it('has no waiting time for earned leave by the month, and none for sick and casual leave', () => {
    expect(sent('EARNED', { credit: 'MONTHLY' })).toMatchObject({ credit: 'MONTHLY', days: 12, afterMonths: 0 });
    expect(sent('OTHER', { credit: 'MONTHLY' }).afterMonths).toBe(12);
    expect(openFields('CASUAL', { credit: 'YEARLY' })).toEqual(['credit', 'days', 'joining', 'carryOver', 'onlyHr']);
  });

  it('refuses what is no number of days, and a list for whom without anybody', () => {
    for (const days of ['', '0', '12.25', '366', 'twelve', '-1', '1,5']) expect(wrong('OTHER', { days }), days).toEqual({ days: 'Type how many days a year, such as 12 or 0.5.' });
    for (const carryOver of ['', '4.5', '366', 'x']) expect(wrong('OTHER', { carryOver }), carryOver).toEqual({ carryOver: 'Type whole days, 0 to 365, or no limit.' });
    expect(wrong('OTHER', { carryOver: '', noLimit: true })).toEqual({});
    expect(wrong('OTHER', { onlySome: true })).toEqual({ forWhom: 'Choose at least one.' });
    // Earned leave is for everybody, so nothing of this is asked there.
    expect(wrong('EARNED', { onlySome: true })).toEqual({});
  });
});

describe('a new leave type', () => {
  it('begins without a number of days, and asks for both names', () => {
    expect(rulesOf('OTHER', NEW_RULES).wrong).toHaveProperty('days');
    expect(rulesOf('DAY_OFF_OWED', NEW_RULES).wrong).toEqual({});
    expect(namesWrong({ name: ' ', shortName: '' })).toEqual({ name: 'Give the leave type a name.', shortName: 'Give it a short name.' });
    expect(namesWrong({ name: 'Marriage leave', shortName: 'Marriage' })).toEqual({});
  });

  it('is of a kind that is not in use, or another one of "Other"', () => {
    const kinds = kindsToAdd([leaveType({ kind: 'EARNED' }), leaveType({ kind: 'SICK', archived: true }), leaveType()]).map(({ value }) => value);
    expect(kinds).not.toContain('EARNED');
    expect(kinds).toEqual(expect.arrayContaining(['SICK', 'OTHER']));
  });

  it('starts today, or with leave when that lies ahead', () => {
    expect([dayToStart(null, '2027-01-05'), dayToStart('2026-12-01', '2027-01-05'), dayToStart('2027-02-01', '2027-01-05')]).toEqual(['2027-01-05', '2027-01-05', '2027-02-01']);
  });
});

it('a refusal stands at a field that is asked for', () => {
  expect(errorFields('EARNED', { credit: 'YEARLY' })).toEqual(['validFrom', 'credit', 'days', 'afterMonths', 'carryOver']);
  expect(errorFields('EARNED', { credit: 'MONTHLY' })).not.toContain('afterMonths');
  // Any change takes the marks of all of them away.
  expect(withRules(NEW_RULES, { credit: 'NONE' as const })).toEqual({ days: '', afterMonths: 0, carryOver: '0', forWhom: [], credit: 'NONE' });
});

it('the same rules are no change, unless the type starts earlier with them', () => {
  const always = leaveType();
  expect(isSameRules(always, formOf(EARNED), '2027-02-01')).toBe(true);
  expect(isSameRules(always, { ...formOf(EARNED), days: '15' }, '2027-02-01')).toBe(false);
  const later = leaveType({ versions: [version({ validFrom: '2027-04-01', state: 'COMING' })] });
  expect([isSameRules(later, formOf(EARNED), '2027-04-01'), isSameRules(later, formOf(EARNED), '2027-02-01')]).toEqual([true, false]);
});
