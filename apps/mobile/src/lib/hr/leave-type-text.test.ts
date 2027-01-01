import { describe, expect, it } from 'vitest';
import { EARNED, leaveType, version } from './leave-type-fixtures';
import { changeText, comingOf, currentOf, givenText, leastText, monthlyText, otherChangesText, rulesOn, takeBackText, typeActions, typeFacts, typeSummary, WAITING_TIMES } from './leave-type-text';

const LATE = 'By the month these days can come later than the law gives them.';
const april = version({ id: 'v2', validFrom: '2027-04-01', state: 'COMING', days: 15 });
const july = version({ id: 'v3', validFrom: '2027-07-01', state: 'COMING', days: 18 });
const labels = (type = leaveType()) => typeActions(type).map(({ label }) => label);

describe('the rules in words', () => {
  it('say how the days are given, and what new rules change', () => {
    expect(givenText(EARNED)).toBe('Yearly, after 12 months');
    expect(givenText({ credit: 'NONE', afterMonths: 0 })).toBe('By hand');
    expect(changeText({ ...EARNED, days: 15, halfDays: false, carryOver: null }, EARNED)).toBe('15 days a year, carried over: no limit, no half days');
    expect(changeText(EARNED, EARNED)).toBe('the same rules');
  });

  it('say what the law gives at least, and how long one waits', () => {
    expect(leastText({ days: 12, afterMonths: 12, carryOver: 45 })).toBe('The law gives at least 12 days a year, after 12 months, and lets people save up 45 days.');
    expect(leastText({ days: 12, afterMonths: 0, carryOver: 0 })).toBe('The law gives at least 12 days a year, from the first day on.');
    expect(WAITING_TIMES.slice(0, 2)).toEqual([{ value: '0', label: 'From the first day on' }, { value: '1', label: 'After 1 month' }]);
    expect(WAITING_TIMES).toHaveLength(13);
    const least = { days: 12, afterMonths: 12, carryOver: 45 };
    expect([monthlyText(least, true), monthlyText(least, false)]).toEqual(['By the month there is no waiting time. Whoever has not had 12 months here yet needs the months so far in the opening balance.', 'By the month there is no waiting time.']);
  });
});

describe('the rules by date', () => {
  it('hold from their day on, and a type that starts later has its first ones', () => {
    const type = leaveType({ versions: [july, april, version()] });
    expect([rulesOn(type, '2027-03-31').id, rulesOn(type, '2027-04-01').id, rulesOn(type, '2028-01-01').id]).toEqual(['v1', 'v2', 'v3']);
    expect([currentOf(type).id, comingOf(type).map(({ id }) => id)]).toEqual(['v1', ['v2', 'v3']]);
    const later = leaveType({ versions: [july, april] });
    expect([currentOf(later).id, rulesOn(later, '2027-01-01').id]).toEqual(['v2', 'v2']);
  });

  it('a row says the rules of today, and below them what comes', () => {
    expect(typeSummary(leaveType())).toEqual(['12 days a year. Yearly, after 12 months']);
    expect(typeSummary(leaveType({ versions: [july, april, version({ credit: 'MONTHLY', warnings: ['LATER_THAN_LAW'] })] }))).toEqual([
      '12 days a year. Monthly, after 12 months', LATE, 'From 1 Apr 2027: 15 days a year, Yearly, after 12 months', 'From 1 Jul 2027: 18 days a year',
    ]);
    // Its first rules are those that the row shows already.
    expect(typeSummary(leaveType({ versions: [july, april] }))).toEqual(['15 days a year. Yearly, after 12 months', 'From 1 Apr 2027', 'From 1 Jul 2027: 18 days a year']);
    expect(typeSummary(leaveType({ archived: true, versions: [april, version({ credit: 'NONE', days: 0, afterMonths: 0 })] }))).toEqual(['By hand']);
  });

  it('opens with the columns of the website', () => {
    expect(typeFacts(leaveType()).map(({ value }) => value)).toEqual(['Marriage', 12, 'Yearly, after 12 months', 'Up to 45 days', 'Yes', 14]);
    expect(typeFacts(leaveType({ kind: 'UNPAID', versions: [version({ credit: 'NONE', days: 0, afterMonths: 0, halfDays: false })] })).map(({ value }) => value)).toEqual(['Marriage', '—', 'By hand', '—', 'No', 14]);
  });
});

describe('what can be done with a type', () => {
  it('only a kind that the law does not ask for can go into the archive', () => {
    expect(labels()).toEqual(['Change the rules', 'Edit the name', 'Archive']);
    expect(labels(leaveType({ kind: 'SICK' }))).toEqual(['Change the rules', 'Edit the name']);
    expect(labels(leaveType({ archived: true }))).toEqual(['Edit the name', 'Take out of the archive']);
  });

  it('each change that is coming can be taken back, but not the only rules of a type', () => {
    expect(labels(leaveType({ versions: [july, april, version()] }))).toEqual(['Change the rules', 'Edit the name', 'Take back the change from 1 Apr 2027', 'Take back the change from 1 Jul 2027', 'Archive']);
    expect(labels(leaveType({ versions: [april] }))).toEqual(['Change the rules', 'Edit the name', 'Archive']);
  });

  it('says what holds without them', () => {
    expect(takeBackText(leaveType({ versions: [april, version()] }), april)).toBe('New rules were to start on 1 Apr 2027. Without them it keeps the rules it has before that day.');
    expect(takeBackText(leaveType({ versions: [july, april] }), april)).toBe('New rules were to start on 1 Apr 2027. Without them the type starts on 1 Jul 2027.');
  });

  it('says what becomes of the changes that are set already', () => {
    const type = leaveType({ versions: [july, april, version()] });
    expect(otherChangesText(leaveType(), '2027-04-01')).toBeNull();
    expect(otherChangesText(type, '2027-04-01')).toBe('This replaces the change that is set for 1 Apr 2027.');
    expect(otherChangesText(type, '2027-02-01')).toBe('Already set: a change from 1 Apr 2027 and from 1 Jul 2027. That stays as it is.');
  });
});
