import { at, byHand, checkIn, checkOut, dayOf, keptAt, leave, NIGHT, shift, typed, workDay } from './attendance.testing';
import { basisOf } from './corrections';
import { whyNotKept } from './day-changes';
import { forgotCheckOut } from './day-counts';
import type { Day } from './day-result';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';
import { whyNoResult } from './typed-times';

/** "DONE PRESENT LEAVE waits" */
const short = ({ state, first, second, waitingForHr }: Day) => [state, first, second, waitingForHr && 'waits'].filter(Boolean).join(' ');
const clock = (iso: string | null) => iso && new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(8, 16).replace('T', ' ');

/** The rest ends at 15:00, and there the halves meet. */
const SHIFT = shift('10:00', '19:00', '14:00', '15:00', 10);
const [FIRST, SECOND, ALL_DAY] = [leave('PAID', null), leave(null, 'PAID'), leave('PAID', 'PAID')];
type More = Parameters<typeof dayOf>[4] & { day?: Partial<WorkDay>; what?: Parameters<typeof workDay>[1] };
/** 24 December with this leave, between days off, as HR sees it. */
function day(halves: WorkDay['leave'], punches: PunchFacts[], now: string, { day: more, what = SHIFT, ...asked }: More = {}): Day {
  const days = ['22', '23', '24', '25', '26'].map((date) => workDay(date, date === '24' ? what : 'OFF', date === '24' ? { leave: halves, ...more } : {}));
  return dayOf('24', days, punches, now, { forHr: true, ...asked });
}
const LATER = '26 12:00';

describe('leave in the second half', () => {
  it('ends the work where the halves meet', () => {
    const came = [checkIn('24 10:00'), checkOut('24 14:00')];
    expect(short(day(SECOND, came, '24 14:59'))).toBe('WORKING');
    const done = day(SECOND, came, '24 15:00');
    expect(short(done)).toBe('DONE PRESENT LEAVE');
    expect(done).toMatchObject({ workedMinutes: 240, lateMinutes: 0, earlyMinutes: 0, cameOnLeave: false });
    expect([clock(done.workFrom), clock(done.workTo)]).toEqual(['24 10:00', '24 15:00']);
  });

  it('a typed check-in after the end of the work: the check-out is in time until 12 hours after it, as for one of the phone', () => {
    const until = (time: string) => day(SECOND, [checkOut(`25 ${time}`)], LATER, { corrections: [typed('24 16:00', null)] }).punches[0];
    expect(until('04:00')).toMatchObject({ state: 'COUNTED', marks: [] });
    expect(until('04:00:00.001')).toMatchObject({ state: 'TO_CHECK', marks: ['AFTER_TIME'] });
  });

  it('without a check-out: closed with the end of the work, 4 hours after the shift', () => {
    expect(short(day(SECOND, [checkIn('24 10:00')], '24 23:00'))).toBe('NOT_CHECKED_OUT');
    const closed = day(SECOND, [checkIn('24 10:00')], '24 23:01');
    expect(short(closed)).toBe('DONE PRESENT LEAVE waits');
    expect([clock(closed.closedAt), closed.workedMinutes]).toEqual(['24 15:00', 240]);
  });

  it('somebody who came after the end of the work can check out for 12 hours', () => {
    expect(clock(day(SECOND, [checkIn('24 16:00')], '24 17:00').checkOutUntil)).toBe('25 04:00');
  });

  it.each<[string, PunchFacts[], number, boolean]>([
    ['an hour to hand over', [checkIn('24 10:00'), checkOut('24 16:00')], 300, false],
    ['a minute more', [checkIn('24 10:00'), checkOut('24 16:01')], 301, true],
    ['back in the evening', [checkIn('24 10:00'), checkOut('24 15:30'), checkIn('24 18:00'), checkOut('24 19:00')], 330, true],
  ])('work in the half on leave: %s', (_, punches, workedMinutes, cameOnLeave) => {
    expect(day(SECOND, punches, '24 20:00')).toMatchObject({ first: 'PRESENT', second: 'LEAVE', workedMinutes, cameOnLeave, waitingForHr: cameOnLeave });
  });

  it('a check-out arrives before its check-in', () => {
    const out = checkOut('24 14:00', { receivedAt: at('24 14:01') });
    expect(short(day(SECOND, [out], '24 15:00'))).toBe('NOT_COMPLETE waits');
    expect(short(day(SECOND, [checkIn('24 10:00', { receivedAt: at('24 15:10') }), out], '24 15:11'))).toBe('DONE PRESENT LEAVE');
  });
});

describe('leave in the first half', () => {
  it('starts the work where the halves meet, with the grace from there', () => {
    expect(short(day(FIRST, [], '24 14:59'))).toBe('STARTS_LATER');
    expect(short(day(FIRST, [], '24 15:00'))).toBe('NOT_IN');
    const late = day(FIRST, [checkIn('24 15:20'), checkOut('24 19:00')], '24 19:01');
    expect(short(late)).toBe('DONE LEAVE PRESENT');
    expect(late).toMatchObject({ workedMinutes: 220, lateMinutes: 20 });
    expect(day(FIRST, [checkIn('24 15:10'), checkOut('24 19:00')], '24 19:01').lateMinutes).toBe(0);
  });

  it('nobody came: the other half is absent and waits', () => {
    expect(short(day(FIRST, [], LATER))).toBe('DONE LEAVE ABSENT waits');
  });
});

it.each<[string, Parameters<typeof shift>, WorkDay['leave'], PunchFacts[], string, number]>([
  ['at the end', ['10:00', '19:00', '18:00', '19:00'], SECOND, [checkIn('24 10:00'), checkOut('24 14:00')], 'DONE PRESENT LEAVE', 240],
  ['at the start', ['10:00', '19:00', '10:00', '11:00'], FIRST, [checkIn('24 15:00'), checkOut('24 19:00')], 'DONE LEAVE PRESENT', 240],
])('a rest %s of the shift: the halves meet in the middle of the working time', (_, times, halves, punches, result, workedMinutes) => {
  const found = day(halves, punches, '24 19:00', { what: shift(...times) });
  expect(short(found)).toBe(result);
  expect(found).toMatchObject({ workedMinutes, lateMinutes: 0, earlyMinutes: 0 });
});

describe('leave for the whole day', () => {
  it('nobody has to do anything', () => {
    expect(short(day(leave('PAID', 'UNPAID'), [], '23 12:00'))).toBe('COMING');
    expect(day(leave('PAID', 'UNPAID'), [], '23 12:00').leave).toEqual(leave('PAID', 'UNPAID'));
    expect(short(day(leave('PAID', 'UNPAID'), [], '24 08:00'))).toBe('DONE LEAVE UNPAID_LEAVE');
    expect(short(day(leave('PAID', 'UNPAID'), [], LATER))).toBe('DONE LEAVE UNPAID_LEAVE');
    expect(day(ALL_DAY, [], LATER)).toMatchObject({ workFrom: null, workTo: null, workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0 });
  });

  it('somebody came: the leave stays, and HR looks at the day', () => {
    const came = [checkIn('24 10:00'), checkOut('24 19:00')];
    const found = day(ALL_DAY, came, '24 20:00');
    expect(short(found)).toBe('DONE LEAVE LEAVE waits');
    expect(found).toMatchObject({ workedMinutes: 480, cameOnLeave: true, lateMinutes: 0 });
    expect(whyNotKept(found)).toBeNull();
    const kept = day(ALL_DAY, came, LATER, { kept: [keptAt()] });
    expect(short(kept)).toBe('DONE LEAVE LEAVE');
    expect(whyNotKept(kept)).not.toBeNull();
  });

  it('is never closed automatically, and nobody forgot a check-out', () => {
    expect(clock(day(ALL_DAY, [checkIn('24 10:30')], '24 12:00').checkOutUntil)).toBe('24 23:00');
    expect(clock(day(ALL_DAY, [checkIn('24 12:00')], '24 13:00').checkOutUntil)).toBe('25 00:00');
    const open = day(ALL_DAY, [checkIn('24 10:30')], LATER);
    expect(short(open)).toBe('NOT_COMPLETE waits');
    expect(open.closedAt).toBeNull();
    expect(forgotCheckOut(open, { now: at(LATER), timeZone: 'Asia/Kolkata' })).toBe(false);
  });

  it('a check-out that the whole shift calls too late is in time', () => {
    const late = day(ALL_DAY, [checkIn('24 12:00'), checkOut('24 23:30')], LATER);
    expect(late.punches.map(({ marks }) => marks)).toEqual([[], []]);
    expect(late.workedMinutes).toBe(690 - 60);
  });
});

describe('somebody who does not check in', () => {
  it('HR marks the other half', () => {
    expect(short(day(FIRST, [], '24 14:59', { day: { way: 'HR_MARKS' } }))).toBe('TO_BE_MARKED');
    expect(short(day(FIRST, [], '24 15:00', { day: { way: 'HR_MARKS' } }))).toBe('TO_BE_MARKED waits');
    expect(short(day(FIRST, [], LATER, { day: { way: 'HR_MARKS' }, corrections: [byHand(null, 'PRESENT')] }))).toBe('DONE LEAVE PRESENT');
    expect(short(day(ALL_DAY, [], LATER, { day: { way: 'HR_MARKS' } }))).toBe('DONE LEAVE LEAVE');
  });

  it('no check-in is needed', () => {
    expect(short(day(SECOND, [], '24 09:59', { day: { way: 'NOT_NEEDED' } }))).toBe('STARTS_LATER');
    expect(short(day(SECOND, [], '24 10:00', { day: { way: 'NOT_NEEDED' } }))).toBe('DONE PRESENT LEAVE');
  });
});

describe('other days', () => {
  it('before attendance has started the leave is told, and nothing waits', () => {
    expect(short(day(FIRST, [], LATER, { day: { attendance: false } }))).toBe('NO_ATTENDANCE LEAVE');
    expect(short(day(ALL_DAY, [], LATER, { day: { attendance: false } }))).toBe('NO_ATTENDANCE LEAVE LEAVE');
    expect(short(day(ALL_DAY, [], '23 12:00', { day: { attendance: false } }))).toBe('NO_ATTENDANCE');
  });

  it('without a shift: a whole day is done, half a day waits for a shift', () => {
    expect(short(day(ALL_DAY, [], LATER, { what: 'NO_SHIFT' }))).toBe('DONE LEAVE LEAVE');
    expect(short(day(FIRST, [], LATER, { what: 'NO_SHIFT' }))).toBe('NO_SHIFT waits');
    expect(short(day(FIRST, [checkIn('24 15:00'), checkOut('24 19:00')], LATER, { what: 'NO_SHIFT' }))).toBe('DONE LEAVE waits');
  });

  it('a night shift: 22 to 6, the halves meet at 2', () => {
    const night = { what: { ...NIGHT, graceMinutes: 10 } };
    expect(day(FIRST, [checkIn('25 02:10'), checkOut('25 06:00')], '25 07:00', night)).toMatchObject({ lateMinutes: 0, first: 'LEAVE', second: 'PRESENT' });
    expect(day(FIRST, [checkIn('25 02:11'), checkOut('25 06:00')], '25 07:00', night)).toMatchObject({ lateMinutes: 11, workedMinutes: 229 });
    expect(short(day(SECOND, [checkIn('24 22:00')], '25 10:00', night))).toBe('NOT_CHECKED_OUT');
    expect(clock(day(SECOND, [checkIn('24 22:00')], '25 10:01', night).closedAt)).toBe('25 02:00');
  });
});

describe('what HR says by hand', () => {
  it('is about the half that is not leave', () => {
    expect(whyNoResult(day(SECOND, [], LATER), { first: 'PRESENT' })).toBeNull();
    expect(whyNoResult(day(SECOND, [], LATER), { first: 'PRESENT', second: 'ABSENT' })).toBe('This is leave. Take the leave back first.');
    expect(whyNoResult(day(null, [], LATER), { first: 'PRESENT' })).toBe('Choose a result for both halves of this day.');
    expect(whyNoResult(day(ALL_DAY, [], LATER), {})).toBe('This is leave. Take the leave back first.');
    expect(short(day(SECOND, [], LATER, { corrections: [byHand('PRESENT', null)] }))).toBe('DONE PRESENT LEAVE');
  });

  it('wins over leave that came later, and the day waits', () => {
    const before = basisOf(workDay('24', SHIFT));
    const found = day(SECOND, [], LATER, { corrections: [byHand('PRESENT', 'PRESENT', '25 10:00', { basis: before })] });
    expect(short(found)).toBe('DONE PRESENT PRESENT waits');
    expect(found.corrected?.lookAgain).toBe('DAY_CHANGED');
  });

  it('a day without leave is stored as before', () => {
    expect(basisOf(workDay('24', SHIFT))).not.toHaveProperty('leave');
    expect([FIRST, SECOND, ALL_DAY].map((halves) => basisOf(workDay('24', SHIFT, { leave: halves })).leave)).toEqual(['FIRST', 'SECOND', 'WHOLE']);
  });

  const cameBack = [checkIn('24 10:00'), checkOut('24 19:00')];

  it('a result for the other half does not say anything about the work on leave', () => {
    const result = byHand('PRESENT', null);
    expect(short(day(SECOND, cameBack, LATER, { corrections: [result] }))).toBe('DONE PRESENT LEAVE waits');
    expect(short(day(SECOND, cameBack, LATER, { corrections: [byHand('PRESENT', null, '25 11:00')], kept: [keptAt('25 10:00')] }))).toBe('DONE PRESENT LEAVE');
  });

  it('leave that HR kept is stronger than a result from before, and a result after that counts again', () => {
    const before = byHand('ABSENT', 'ABSENT', '25 09:00');
    const kept = [keptAt('25 10:00')];
    expect(short(day(ALL_DAY, cameBack, LATER, { corrections: [before], kept }))).toBe('DONE LEAVE LEAVE');
    expect(short(day(SECOND, cameBack, LATER, { corrections: [before], kept }))).toBe('DONE ABSENT LEAVE');
    expect(short(day(SECOND, cameBack, LATER, { corrections: [byHand('ABSENT', null, '25 11:00')], kept }))).toBe('DONE ABSENT LEAVE');
  });

  it('the day of leave is kept until something new is entered or comes in', () => {
    const before = basisOf(workDay('24', SHIFT));
    const times = (when: string) => typed('24 10:00', '24 19:00', when, { basis: before });
    // The times came first, then the leave, and then HR kept the day.
    expect(short(day(SECOND, [], LATER, { corrections: [times('25 09:00')], kept: [keptAt('25 10:00')] }))).toBe('DONE PRESENT LEAVE');
    expect(short(day(SECOND, [], LATER, { corrections: [times('25 11:00')], kept: [keptAt('25 10:00')] }))).toBe('DONE PRESENT LEAVE waits');
    const late = checkOut('24 19:30', { receivedAt: at('25 11:00') });
    expect(short(day(SECOND, [...cameBack, late], LATER, { kept: [keptAt('25 10:00')] }))).toBe('DONE PRESENT LEAVE waits');
    expect(short(day(ALL_DAY, cameBack, LATER, { kept: [keptAt('25 10:00', { basis: basisOf(workDay('24', SHIFT, { leave: SECOND })) })] }))).toBe('DONE LEAVE LEAVE waits');
  });
});
