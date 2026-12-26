import { describe, expect, it } from 'vitest';
import type { Day, DayPlace, HalfResult } from '@/hooks/use-attendance';
import { asha, at, closed, day, empty, night, onLeave, punch, row } from './attendance-fixtures';
import { canKeepLeave, dayText, flagsOf, GROUPS, handText, inGroup, placeText, REASON, reasonsOf, resultText, shiftText } from './day-text';

const PLAIN = { waiting: false, corrected: false };
const halves = (first: HalfResult | null, second = first): Partial<Day> => ({ first, second });
const told = { id: 'c1', reason: 'Forgot', by: 'Meena', at: at('19:00') };
const correctedBy = (patch: Partial<NonNullable<Day['corrected']>>) => ({ corrected: { times: null, result: null, lookAgain: null, ...patch } });

describe('the word for a day', () => {
  it.each<[Partial<Day>, string]>([
    [{}, 'Present'],
    [{ state: 'WORKING', ...halves(null), checkOut: null }, 'In'],
    [{ state: 'NOT_IN', ...empty }, 'Not in'],
    [{ state: 'STARTS_LATER', ...empty }, 'Starts later'],
    [{ state: 'NOT_CHECKED_OUT', ...halves(null) }, 'Not checked out'],
    [{ state: 'NOT_COMPLETE', ...halves(null) }, 'Not complete'],
    [{ state: 'NO_SHIFT', kind: 'NO_SHIFT', shift: null, ...empty }, 'No shift'],
    // In and out on a day without a shift.
    [{ kind: 'NO_SHIFT', shift: null, ...halves(null) }, 'No shift'],
    [{ state: 'TO_BE_MARKED', way: 'HR_MARKS', ...empty }, 'To be marked by HR'],
    [{ ...empty, ...halves('ABSENT') }, 'Absent'],
    [halves('UNPAID_LEAVE'), 'Unpaid leave'],
    [halves('PRESENT', 'ABSENT'), 'First half present, second half absent'],
    [{ state: 'FREE', kind: 'OFF', shift: null, ...empty, ...halves('OFF') }, 'Day off'],
    [{ state: 'FREE', kind: 'HOLIDAY', shift: null, holiday: 'Christmas', ...empty, ...halves('HOLIDAY') }, 'Christmas'],
    [{ state: 'COMING', ...empty }, 'Still to come'],
    [{ state: 'NO_ATTENDANCE', ...empty }, 'No attendance'],
    [{ state: 'NO_ATTENDANCE', kind: 'NOT_WORKING', shift: null, ...empty }, 'Does not work here'],
    [halves('LEAVE', 'UNPAID_LEAVE'), 'First half on leave, second half unpaid leave'],
    [{ kind: 'NO_SHIFT', shift: null, ...halves('LEAVE', null) }, 'First half on leave, second half no shift'],
    // A day to come and one before attendance have no result, and still the leave.
    [{ state: 'COMING', ...empty, leave: { first: onLeave(), second: onLeave() } }, 'On leave'],
    [{ state: 'COMING', ...empty, leave: { first: null, second: onLeave({ paid: false }) } }, 'First half still to come, second half unpaid leave'],
    [{ state: 'NO_ATTENDANCE', ...empty, first: 'LEAVE', leave: { first: onLeave(), second: null } }, 'First half on leave, second half no attendance'],
    // They can still come in the other half.
    [{ state: 'NOT_IN', ...empty, leave: { first: onLeave(), second: null } }, 'Not in'],
  ])('%o is "%s"', (patch, text) => {
    expect(resultText(day(patch))).toBe(text);
  });

  it('has only the halves that HR set', () => {
    expect([handText({ first: 'PRESENT', second: 'PRESENT' }), handText({ first: 'PRESENT', second: null }), handText({ first: null, second: 'ABSENT' })]).toEqual(['Present', 'First half present', 'Second half absent']);
  });

  it('is never "Absent" while the day is open', () => {
    for (const state of ['STARTS_LATER', 'NOT_IN', 'WORKING', 'NOT_CHECKED_OUT', 'NOT_COMPLETE', 'NO_SHIFT', 'TO_BE_MARKED'] as const) {
      expect(resultText(day({ state, ...halves(null) }))).not.toMatch(/absent/i);
    }
  });

  it('has the times, how late, and who has to look at it', () => {
    expect(dayText(day({ lateMinutes: 22, checkIn: at('09:22') }), PLAIN)).toBe('Present, late 22 minutes, in 09:22, out 18:04, worked 8 h 6 min');
    expect(dayText(day({ lateMinutes: 65 }), PLAIN)).toMatch('late 1 h 5 min');
    expect(dayText(day({ lateMinutes: 1 }), PLAIN)).toMatch('late 1 minute,');
    expect(dayText(closed(), { waiting: true, corrected: true })).toBe('Present, in 08:58, out 18:00, closed automatically, worked 8 h 6 min, corrected by HR, waiting for HR');
    expect(dayText(day({ shift: night, checkIn: at('20:55'), checkOut: at('06:05', '2026-12-24') }), PLAIN)).toBe('Present, in 20:55, out 06:05, 24 Dec, worked 8 h 6 min');
  });

  it('says how long they worked: a day with both times can still be nearly empty', () => {
    expect(dayText(day({ workedMinutes: 20 }), PLAIN)).toBe('Present, in 08:58, out 18:04, worked 20 minutes');
    expect(dayText(day({ workedMinutes: 0 }), PLAIN)).toMatch(/worked 0 minutes$/);
    expect(dayText(day({ state: 'WORKING', ...halves(null), checkOut: null, workedMinutes: 0 }), PLAIN)).toBe('In, in 08:58');
    expect(dayText(day({ state: 'NOT_IN', ...empty }), PLAIN)).toBe('Not in');
  });

  it('says when a shift ends on the next day', () => {
    expect(shiftText(day())).toBe('General, 09:00 to 18:00');
    expect(shiftText(day({ shift: night }))).toBe('Night, 21:00 to 06:00, next day');
  });
});

describe('the groups', () => {
  const groups = (place: DayPlace | null, patch: Partial<Day> = {}, waiting = false) => GROUPS.filter(({ value }) => inGroup(row(asha, day(patch), place, waiting), value)).map(({ value }) => value);

  it.each<[DayPlace, string]>([
    ['IN', 'in'], ['NOT_IN', 'out'], ['ON_LEAVE', 'leave'], ['STARTS_LATER', 'later'], ['OFF', 'off'], ['NO_SHIFT', 'no-shift'], ['HR_MARKS', 'hr-marks'],
  ])('puts %s in one group', (place, expected) => {
    expect(groups(place)).toEqual([expected]);
    expect(groups(place, {}, true)).toEqual([expected, 'look']);
  });

  it('has late people among those who are in, and nobody else', () => {
    expect(groups('IN', { lateMinutes: 12 })).toEqual(['in', 'late']);
    expect(groups('NOT_IN', { lateMinutes: 12 })).toEqual(['out']);
  });

  it('has nobody whose shop has not started, but for what HR has to look at', () => {
    expect(groups(null)).toEqual([]);
    expect(groups(null, {}, true)).toEqual(['look']);
  });
});

describe('the marks beside the result', () => {
  it('has each mark once, and "Sent later" also when nobody has to look', () => {
    const punches = [punch({ state: 'TO_CHECK', marks: ['OUTSIDE', 'SENT_LATER'] }), punch({ id: 'p2', kind: 'OUT', state: 'TO_CHECK', marks: ['OUTSIDE'] })];
    expect(flagsOf(row(asha, day({ punches, waitingForHr: true })))).toEqual(['for-hr', 'outside', 'sent-later']);
    expect(flagsOf(row(asha, day({ punches: [punch({ state: 'ACCEPTED', marks: ['OUTSIDE', 'SENT_LATER'] })] })))).toEqual(['sent-later']);
    expect(flagsOf(row(asha, day()))).toEqual([]);
  });
});

describe('why a day waits', () => {
  const waits = (patch: Partial<Day>) => reasonsOf(day({ waitingForHr: true, ...patch }));
  const two = (second: Partial<Parameters<typeof punch>[0]>) => [punch(), punch({ id: 'p2', kind: 'OUT', time: at('18:04'), ...second })];

  const holiday = (patch: Partial<Day> = {}): Partial<Day> => ({ ...empty, state: 'TO_BE_MARKED', first: 'HOLIDAY', second: 'HOLIDAY', holiday: 'Pongal', way: 'NOT_NEEDED', kept: null, ...patch });

  it.each<[string, Partial<Day>, string[]]>([
    ['a check-in to look at', { punches: [punch({ state: 'TO_CHECK' })] }, ['CHECK']],
    ['closed automatically', closed(), ['CLOSED']],
    ['closed automatically, with a check-in to look at', closed({ punches: [punch({ state: 'TO_CHECK' })] }), ['CHECK', 'CLOSED']],
    ['two times', closed({ checkOut: at('18:04'), punches: two({}) }), ['TWO_TIMES']],
    ['no shift', { state: 'NO_SHIFT', ...empty }, ['NO_SHIFT']],
    ['work without a shift', { shift: null, kind: 'NO_SHIFT', ...halves(null) }, ['NO_SHIFT']],
    ['to be marked', { state: 'TO_BE_MARKED', ...empty }, ['TO_BE_MARKED']],
    ['not complete', { state: 'NOT_COMPLETE', ...halves(null), checkOut: null }, ['NOT_COMPLETE']],
    ['absent', { ...empty, ...halves('ABSENT') }, ['ABSENT']],
    ['another shift after a confirmed end', { endOpen: true }, ['END']],
    ['a check-in to look at, after HR confirmed the end', closed({ endOpen: false, punches: [punch({ state: 'TO_CHECK' })] }), ['CHECK']],
    ['two check-ins in a row, after HR confirmed the end', closed({ endOpen: false, punches: [punch(), punch({ id: 'p3', time: at('09:05') })] }), ['NOT_SURE']],
    ['two check-ins in a row while they work', { state: 'WORKING', ...halves(null), checkOut: null, punches: [punch(), punch({ id: 'p3', time: at('10:00') })] }, ['NOT_SURE']],
    ['two check-outs at the end', { endOpen: true, checkOut: at('13:00'), punches: [punch(), punch({ id: 'p3', kind: 'OUT', time: at('13:00') }), punch({ id: 'p2', kind: 'OUT', time: at('18:04') })] }, ['TWO_ENDS']],
    ['two check-outs in the middle, with both times typed', {
      ...correctedBy({ times: { ...told, request: null, checkIn: at('08:58'), checkOut: at('18:04') } }),
      punches: [punch(), punch({ id: 'p3', kind: 'OUT', time: at('10:00') }), punch({ id: 'p4', kind: 'OUT', time: at('13:00') }), punch({ id: 'p5', time: at('14:00') })],
    }, ['MISSING_IN']],
    ['work outside the shift only', { ...halves('ABSENT'), checkIn: at('18:30'), checkOut: at('20:30'), workedMinutes: 120 }, ['OUTSIDE_SHIFT']],
    ['a half that was missed', { second: 'ABSENT' }, ['HALF_ABSENT']],
    ['a half that was missed, with a check-in to look at', { second: 'ABSENT', punches: [punch({ state: 'TO_CHECK' }), punch({ id: 'p2', kind: 'OUT' })] }, ['CHECK', 'HALF_ABSENT']],
    ['a half that was missed, and two check-outs in the middle', {
      first: 'ABSENT', punches: [punch(), punch({ id: 'p3', kind: 'OUT', time: at('09:30') }), punch({ id: 'p4', kind: 'OUT', time: at('10:00') }), punch({ id: 'p5', time: at('14:00') }), punch({ id: 'p6', kind: 'OUT', time: at('18:04') })],
    }, ['HALF_ABSENT', 'MISSING_IN']],
    ['a half that was missed by the times HR typed', { ...empty, first: 'ABSENT', second: 'PRESENT', ...correctedBy({ times: { ...told, request: null, checkIn: at('14:00'), checkOut: at('18:00') } }) }, ['HALF_ABSENT']],
    ['a shift on a holiday, without a check-in', holiday(), ['HOLIDAY_TO_MARK']],
    ['a shift on a holiday, with one that HR rejected', holiday({ punches: [punch({ state: 'REJECTED' })] }), ['HOLIDAY_TO_MARK']],
    ['a shift on a holiday, with only one time', holiday(correctedBy({ times: { ...told, request: null, checkIn: at('09:00'), checkOut: null } })), ['NOT_COMPLETE']],
    ['a shift on a holiday, with a check-in and a check-out that HR accepted', holiday({ checkIn: at('08:58'), checkOut: at('18:04'), punches: two({}) }), ['HOLIDAY_WORKED']],
    ['a shift on a holiday, with a check-in that HR accepted', holiday({ checkIn: at('08:58'), punches: [punch()] }), ['NOT_COMPLETE']],
    ['a shift on a holiday, from a server that cannot keep the day', { ...holiday(), ...empty, kept: undefined }, ['TO_BE_MARKED']],
    ['nobody came, on a holiday with a shift', { ...empty, ...halves('ABSENT'), holiday: 'Pongal' }, ['ABSENT_HOLIDAY']],
    ['times typed after a result that takes the pay', { ...halves('ABSENT'), ...correctedBy({ lookAgain: 'TIMES_AFTER_RESULT', result: { ...told, first: 'ABSENT', second: 'ABSENT' } }) }, ['TIMES_AFTER_RESULT']],
    ['work on a whole day of leave', { ...halves('LEAVE'), leave: { first: onLeave(), second: onLeave() }, cameOnLeave: true, kept: null }, ['CAME_ON_LEAVE']],
    ['work on leave until the shift closed the day', closed({ second: 'LEAVE', leave: { first: null, second: onLeave() }, cameOnLeave: true, kept: null }), ['CLOSED', 'CAME_ON_LEAVE']],
    ['a half that was missed beside a half on leave', { first: 'LEAVE', second: 'ABSENT', leave: { first: onLeave(), second: null }, cameOnLeave: false }, ['HALF_ABSENT']],
    ['a half on leave without a shift', { kind: 'NO_SHIFT', shift: null, ...halves('LEAVE', null), leave: { first: onLeave(), second: null } }, ['NO_SHIFT']],
    ['two check-ins in a row', { punches: [punch(), punch({ id: 'p3', time: at('09:10') }), punch({ id: 'p2', kind: 'OUT' })] }, ['NOT_SURE']],
    ['a check-in after the shift, without a check-out before it', { workTo: at('18:00'), punches: [punch(), punch({ id: 'p3', time: at('19:30') }), punch({ id: 'p2', kind: 'OUT', time: at('21:00') })] }, ['CAME_BACK']],
    ['the same beside a check-in that HR typed', {
      workTo: at('18:00'), ...correctedBy({ times: { ...told, request: null, checkIn: at('08:45'), checkOut: null } }), punches: [punch({ id: 'p3', time: at('19:30') }), punch({ id: 'p2', kind: 'OUT', time: at('21:00') })],
    }, ['CAME_BACK']],
    ['a second check-in before the end of the shift', { workTo: at('18:00'), punches: [punch(), punch({ id: 'p3', time: at('17:59') }), punch({ id: 'p2', kind: 'OUT', time: at('21:00') })] }, ['NOT_SURE']],
    ['a result by hand that leaves the end open', { endOpen: true, checkOut: null, punches: [punch({ state: 'TO_CHECK' })], ...correctedBy({ result: { ...told, first: 'PRESENT', second: 'PRESENT' } }) }, ['NOT_COMPLETE']],
    ['a shift changed after a correction', correctedBy({ lookAgain: 'DAY_CHANGED', result: { ...told, first: 'ABSENT', second: 'ABSENT' } }), ['DAY_CHANGED']],
  ])('%s', (_name, patch, reasons) => {
    expect(waits(patch)).toEqual(reasons);
  });

  it('says what is left to do about a refused check-in once HR has corrected the day', () => {
    const refused = { punches: [punch({ state: 'REFUSED' })] };
    for (const corrected of [{ result: { ...told, first: 'PRESENT', second: 'PRESENT' } as const }, { times: { ...told, request: null, checkIn: at('09:00'), checkOut: at('18:00') } }]) {
      expect(reasonsOf(day({ ...refused, ...correctedBy(corrected) }))).toEqual(['REFUSED_CORRECTED']);
    }
    expect(reasonsOf(day({ ...refused, ...correctedBy({ times: { ...told, request: null, checkIn: at('09:00'), checkOut: null } }) }))).toEqual(['REFUSED']);
  });

  it('has a sentence for each that does not say what is not so', () => {
    expect(REASON.CLOSED).not.toMatch(/Nobody/);
    expect(REASON.OUTSIDE_SHIFT).not.toMatch(/did not come/);
    expect(REASON.ABSENT_HOLIDAY).not.toMatch(/“Absent”/);
    expect(REASON.CAME_BACK).toMatch(/If they never left, reject the second check-in and enter the check-out\.$/);
  });

  it('is only the refused check-in when the day itself does not wait', () => {
    expect(reasonsOf(day({ state: 'NOT_IN', ...empty, punches: [punch({ state: 'REFUSED' })] }))).toEqual(['REFUSED']);
    expect(reasonsOf(day({ state: 'NO_ATTENDANCE', ...empty, punches: [punch({ state: 'REFUSED' })] }))).toEqual([]);
    expect(reasonsOf(day())).toEqual([]);
  });
});

it('leave can be kept once it is settled when the work ended, and only one time', () => {
  const came = (patch: Partial<Day> = {}) => canKeepLeave(day({ cameOnLeave: true, kept: null, ...patch }));
  expect(came()).toBe(true);
  expect([came({ endOpen: true }), came({ kept: { reason: 'Agreed', by: 'Meena', at: at('19:00') } }), came({ cameOnLeave: undefined }), came({ kept: undefined })]).toEqual([false, false, false, false]);
});

describe('the place', () => {
  it.each([
    [{ place: 'AT_SHOP', distance: 40 }, 'At Main shop (40 m)'],
    [{ place: 'AT_SHOP', distance: null }, 'At Main shop'],
    [{ place: 'OUTSIDE', distance: 1204 }, '1.2 km from Main shop'],
    [{ place: 'UNKNOWN', distance: 300 }, 'Place not sure, by the phone 300 m from Main shop'],
    [{ place: 'UNKNOWN', distance: null, shop: null }, 'Place not known'],
  ] as const)('%o', (patch, text) => {
    expect(placeText(punch(patch))).toBe(text);
  });
});
