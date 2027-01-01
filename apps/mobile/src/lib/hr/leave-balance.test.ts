import { describe, expect, it } from 'vitest';
import { asha } from './attendance-fixtures';
import { balanceLine, balanceNotes, countedOf, daysDone, daysLine, daysProblems, firstDayToAdd, isOwed, lastDayToGive, lateOf, lateText, mayAddDays, mayEnterOpening, misplacedOf, openingDays, openingFormOf, openingHint, openingProblems, typesToAdd, type DaysForm } from './leave-balance';
import type { LeaveBalance, LeaveType, PersonLeave } from './leave-types';

const balance = (patch: Partial<LeaveBalance> = {}): LeaveBalance & { left: number } => ({ typeId: 'casual', name: 'Casual leave', shortName: 'Casual', kind: 'CASUAL', left: 4.5, creditedThisYear: 12, comingLeave: 0, fromLastYear: null, ...patch }) as LeaveBalance & { left: number };
const owed = balance({ typeId: 'owed', name: 'Day off that is owed', shortName: 'Owed', kind: 'DAY_OFF_OWED', left: 2 });
const unpaid = balance({ typeId: 'unpaid', name: 'Leave without pay', kind: 'UNPAID', left: null });
const type = (id: string, patch: Partial<LeaveType> = {}): LeaveType => ({ id, name: id, shortName: id, archived: false, versions: [], ...patch });
const person = (patch: Partial<PersonLeave> = {}): PersonLeave => ({
  ...asha, balances: [balance(), owed, unpaid], noJoiningDay: false, lateDays: 1, canChange: true, years: [2027], year: { year: 2027, from: '2027-01-01', to: '2027-12-31' },
  opening: { day: '2027-01-01', days: [{ typeId: 'casual', days: 7.5 }, { typeId: 'sick', days: null }] }, lines: [], misplaced: [], ...patch,
});

describe('what somebody has left', () => {
  it('leaves out types whose days are not counted', () => {
    expect(countedOf(person()).map(({ typeId }) => typeId)).toEqual(['casual', 'owed']);
  });

  it('stands in one line with what is worth knowing about it', () => {
    expect(balanceLine(balance(), 0)).toBe('Casual: 4.5');
    expect(balanceLine(balance({ fromLastYear: 2, comingLeave: 1 }), 3)).toBe('Casual: 4.5, 2 from last year, 1 day coming, 3 late');
    expect(balanceLine(balance({ left: 0, fromLastYear: 0 }), 0)).toBe('Casual: 0');
  });

  it('is explained on the page of the person', () => {
    expect(balanceNotes(balance())).toEqual(['12 added this year']);
    expect(balanceNotes(balance({ fromLastYear: 0, comingLeave: 1.5 }))).toEqual(['0 from last year, 12 added this year', '1.5 days of coming leave are taken off already']);
    expect(balanceNotes(balance({ comingLeave: 1 }))[1]).toBe('1 day of coming leave is taken off already');
    expect([lateOf(balance(), person()), lateOf(owed, person())]).toEqual([0, 1]);
    expect(lateText(2)).toBe('2 days should have been given by now');
  });

  it('says beside its type what to put right, and with the name of one that is not for them any more', () => {
    const wrong = misplacedOf(person({ misplaced: [{ typeId: 'casual', text: 'One.' }, { typeId: 'casual', text: 'Two.' }, { typeId: 'sick', text: 'Three.' }, { typeId: 'gone', text: 'Four.' }] }), [type('sick', { name: 'Sick leave' })]);
    expect([wrong.of('casual'), wrong.of('owed')]).toEqual([['One.', 'Two.'], []]);
    expect(wrong.others).toEqual([{ type: 'Sick leave', text: 'Three.' }, { type: 'Leave', text: 'Four.' }]);
  });
});

describe('who can enter days', () => {
  const types = [type('casual'), type('owed', { archived: true }), type('unpaid'), type('sick')];
  it('only of types in use that the person has', () => {
    expect(typesToAdd(person(), types).map(({ id }) => id)).toEqual(['casual']);
  });

  it('nobody on the own record, and nobody before leave has started', () => {
    const on = { from: '2027-01-01', today: '2027-01-15' };
    expect(mayAddDays(person(), types, on)).toBe(true);
    expect([mayAddDays(person({ canChange: false }), types, on), mayAddDays(person(), [], on), mayAddDays(person(), types, { ...on, today: '2026-12-31' })]).toEqual([false, false, false]);
    expect([mayEnterOpening(person()), mayEnterOpening(person({ canChange: false })), mayEnterOpening(person({ opening: null })), mayEnterOpening(person({ opening: { day: '2027-01-01', days: [] } }))]).toEqual([true, false, false, false]);
  });

  it('from the first day that can still change, and not before leave', () => {
    expect([firstDayToAdd('2026-12-01', '2026-04-01'), firstDayToAdd('2026-12-01', '2027-01-01')]).toEqual(['2026-12-01', '2027-01-01']);
  });
});

describe('a line by hand', () => {
  const form = (patch: Partial<DaysForm> = {}): DaysForm => ({ typeId: 'casual', way: 'ADD', days: '1.5', day: '2027-01-15', giveBy: '', reason: ' Worked on Pongal ', ...patch });
  it('asks for a type, a number and a reason', () => {
    expect(Object.keys(daysProblems(form({ typeId: '', days: '', reason: ' ' })))).toEqual(['typeId', 'days', 'reason']);
    for (const days of ['0', '-1', '1.234', '366', 'two']) expect(daysProblems(form({ days })), days).toEqual({ days: 'Type a number of days, such as 2 or 0.5.' });
    expect(daysProblems(form())).toEqual({});
  });

  it('is a plus or a minus', () => {
    expect(daysLine(form(), false)).toEqual({ typeId: 'casual', days: 1.5, day: '2027-01-15', reason: 'Worked on Pongal' });
    expect(daysLine(form({ way: 'TAKE', days: '2' }), false).days).toBe(-2);
    expect([daysDone(form({ days: '1' })), daysDone(form({ way: 'TAKE' }))]).toEqual(['1 day added', '1.5 days taken away']);
  });

  it('of a day off that is owed has a day until which it is given, and only when it is added', () => {
    const all = person().balances;
    expect([isOwed(form({ typeId: 'owed' }), all), isOwed(form({ typeId: 'owed', way: 'TAKE' }), all), isOwed(form(), all)]).toEqual([true, false, false]);
    expect(lastDayToGive('2027-01-15')).toBe('2027-03-31');
    expect([daysLine(form(), true).giveBy, daysLine(form({ giveBy: '2027-02-10' }), true).giveBy]).toEqual(['2027-03-31', '2027-02-10']);
  });
});

describe('the opening balance', () => {
  it('has a field for each type, and sends back the numbers that were on screen', () => {
    const form = openingFormOf(person());
    expect(form).toEqual({ rows: [{ typeId: 'casual', was: 7.5 }, { typeId: 'sick', was: null }], 'days:casual': '7.5', 'days:sick': '' });
    expect(openingDays({ ...form, 'days:casual': '8' })).toEqual([{ typeId: 'casual', was: 7.5, days: 8 }, { typeId: 'sick', was: null, days: 0 }]);
    expect([openingHint(7.5), openingHint(null)]).toEqual(['Now 7.5 days.', 'Nothing entered yet.']);
  });

  it('takes an empty field as 0, and nothing that is no number of days', () => {
    const form = openingFormOf(person());
    expect(openingProblems(form)).toEqual({});
    expect(openingProblems({ ...form, 'days:sick': '400' })).toEqual({ 'days:sick': 'Type a number from 0 to 365 with at most two decimals.' });
  });

  it('is empty for somebody who joined later', () => {
    expect(openingFormOf(person({ opening: null }))).toEqual({ rows: [] });
  });
});
