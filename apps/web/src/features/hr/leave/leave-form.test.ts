import { describe, expect, it } from 'vitest';
import type { LeaveKind, LeaveRules } from '@/hooks/use-leave';
import { formOf, NEW_RULES, openFields, rulesOf, type RulesForm } from './leave-form';
import { changeText, givenText, numberOf, openingText, yearText } from './leave-text';

const EARNED: LeaveRules = { credit: 'YEARLY', days: 12, afterMonths: 12, joining: 'ALL', carryOver: 45, halfDays: true, forWhom: [], onlyHr: false };
const sent = (kind: LeaveKind, patch: Partial<RulesForm> = {}) => rulesOf(kind, { ...formOf(EARNED), ...patch }).rules;
const wrong = (kind: LeaveKind, patch: Partial<RulesForm>) => rulesOf(kind, { ...formOf(EARNED), ...patch }).wrong;

describe('what is sent for a leave type', () => {
  it('sends rules that nobody touched as they are', () => {
    expect(sent('EARNED')).toEqual(EARNED);
    const some: LeaveRules = { ...EARNED, carryOver: null, days: 0.5, forWhom: ['INTERN'], onlyHr: true, joining: 'MONTHS_LEFT' };
    expect(rulesOf('OTHER', formOf(some)).rules).toEqual(some);
  });

  it('sends what a kind fixes, whatever was typed before for another kind', () => {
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
    for (const days of ['', '0', '12.25', '366', 'twelve', '-1', '1,5']) expect(wrong('OTHER', { days })).toEqual({ days: 'Type how many days a year, such as 12 or 0.5.' });
    for (const carryOver of ['', '4.5', '366', 'x']) expect(wrong('OTHER', { carryOver })).toEqual({ carryOver: 'Type whole days, 0 to 365, or no limit.' });
    expect(wrong('OTHER', { carryOver: '', noLimit: true })).toEqual({});
    expect(wrong('OTHER', { onlySome: true })).toEqual({ forWhom: 'Choose at least one.' });
    // Earned leave is for everybody, so nothing of this is asked there.
    expect(wrong('EARNED', { onlySome: true })).toEqual({});
  });

  it('begins a new type without a number of days', () => {
    expect(rulesOf('OTHER', NEW_RULES).wrong).toHaveProperty('days');
    expect(rulesOf('DAY_OFF_OWED', NEW_RULES).wrong).toEqual({});
  });
});

describe('the words of leave', () => {
  it('says how the days are given, and what new rules change', () => {
    expect(givenText(EARNED)).toBe('Yearly, after 12 months');
    expect(givenText({ ...EARNED, credit: 'NONE', days: 0, afterMonths: 0 })).toBe('By hand');
    expect(changeText({ ...EARNED, days: 15, halfDays: false, carryOver: null }, EARNED)).toBe('15 days a year, carried over: no limit, no half days');
    expect(changeText(EARNED, EARNED)).toBe('the same rules');
  });

  it('names a leave year by the month it starts with', () => {
    expect(yearText(2027, 1)).toBe('2027');
    expect(yearText(2027, 4)).toBe('April 2027 to March 2028');
    expect(openingText('each person', '2027-01-01', 1)).toBe('What each person has left at the start of 1 Jan 2027, before the days given on that day. Without the days of 2027.');
    expect(openingText('Asha', '2027-03-01', 1)).toBe('What Asha has left at the start of 1 Mar 2027, before the days given on that day.');
  });

  it('reads a number as people type it', () => {
    expect(['7.5', ' 0 ', '.5', '7.', '-1', '1e3', ''].map(numberOf)).toEqual([7.5, 0, 0.5, null, null, null, null]);
  });
});
