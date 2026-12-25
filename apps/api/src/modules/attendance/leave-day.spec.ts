import { at, byHand, checkIn, checkOut, dayOf, keptAt, LEAVE, onLeave, shift, typed, workDay } from './attendance.testing';
import { basisOf } from './corrections';
import { correctionChanges, undoneChanges, whyNotKept } from './day-changes';
import { countDays, forgotCheckOut, monthDay } from './day-counts';
import type { Day } from './day-result';
import type { PunchFacts } from './punch';
import { lastCheckOut, punchesByDay, shiftSpan, workSpan, type WorkDay } from './punch-days';
import { totalsOf } from './report-lines';
import { placeOf } from './today';
import { whyNoResult } from './typed-times';
import { waitingDays } from './waiting';

/** 10 to 19 with a rest from 14 to 15: the halves meet at 15:00. */
const SHIFT = shift('10:00', '19:00', '14:00', '15:00', 10);
const UNPAID = { ...LEAVE, requestId: 'leave-2', paid: false };
const [FIRST, SECOND, WHOLE] = [onLeave('first'), onLeave('second'), onLeave('whole')];

type What = Parameters<typeof workDay>[1];
type More = Parameters<typeof dayOf>[4];
/** 24 December between days off, as HR sees it, at noon of the 26th when nothing else is said. */
const day = (leave: Partial<WorkDay>, punches: PunchFacts[], now = '26 12:00', more: More = {}, what: What = SHIFT) =>
  dayOf('24', ['22', '23', '24', '25', '26'].map((one) => workDay(one, one === '24' ? what : 'OFF', one === '24' ? leave : {})), punches, now, { forHr: true, ...more });

/** "DONE PRESENT LEAVE waits" */
const short = ({ state, first, second, waitingForHr }: Day) => [state, first, second, waitingForHr && 'waits'].filter(Boolean).join(' ');
/** An instant as India's clocks show it: "24 18:00". */
const clock = (iso: string | null) => iso && new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(8, 16).replace('T', ' ');
const from = (start: string, end: string) => [checkIn(`24 ${start}`), checkOut(`24 ${end}`)];

describe('leave in one half', () => {
  it('second half: the work ends where the halves meet', () => {
    const came = from('10:00', '14:00');
    expect(short(day(SECOND, came, '24 14:59'))).toBe('WORKING');
    const done = day(SECOND, came, '24 15:00');
    expect(short(done)).toBe('DONE PRESENT LEAVE');
    expect(done).toMatchObject({ workedMinutes: 240, lateMinutes: 0, earlyMinutes: 0, cameOnLeave: false, leave: SECOND.leave });
    expect([clock(done.workFrom), clock(done.workTo)]).toEqual(['24 10:00', '24 15:00']);
    expect(day(SECOND, from('10:00', '13:00'), '24 15:00').earlyMinutes).toBe(60);
  });

  it('first half: the work starts where the halves meet, with the grace minutes of the shift', () => {
    expect(short(day(FIRST, [], '24 14:59'))).toBe('STARTS_LATER');
    expect(short(day(FIRST, [], '24 15:00'))).toBe('NOT_IN');
    const late = day(FIRST, from('15:20', '19:00'));
    expect(short(late)).toBe('DONE LEAVE PRESENT');
    expect(late).toMatchObject({ lateMinutes: 20, workedMinutes: 220, earlyMinutes: 0 });
    expect(day(FIRST, from('15:10', '19:00')).lateMinutes).toBe(0);
  });

  it('nobody came to the other half: absent there, never on leave', () => {
    expect(short(day(FIRST, []))).toBe('DONE LEAVE ABSENT waits');
    expect(short(day(SECOND, []))).toBe('DONE ABSENT LEAVE waits');
  });

  it('a missed half waits also before the day from which one missed half does', () => {
    const early = ['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'].map((one) => workDay(one, one === '2026-11-24' ? SHIFT : 'OFF', one === '2026-11-24' ? FIRST : {}));
    expect(short(dayOf('2026-11-24', early, [], '2026-11-26 12:00'))).toBe('DONE LEAVE ABSENT waits');
  });

  it('without a check-out: closed where the halves meet, 4 hours after the shift', () => {
    expect(short(day(SECOND, [checkIn('24 10:00')], '24 15:00'))).toBe('NOT_CHECKED_OUT');
    const closed = day(SECOND, [checkIn('24 10:00')], '24 23:00:00.001');
    expect(short(closed)).toBe('DONE PRESENT LEAVE waits');
    expect(clock(closed.closedAt)).toBe('24 15:00');
    expect(closed.workedMinutes).toBe(240);
  });

  it('a check-in after the work has 12 hours for the check-out, which is then not too late', () => {
    expect(clock(day(SECOND, [checkIn('24 16:00')], '24 17:00').checkOutUntil)).toBe('25 04:00');
    const inTime = day(SECOND, [checkIn('24 16:00'), checkOut('25 01:00')]);
    expect(inTime.punches.map(({ marks }) => marks)).toEqual([[], []]);
    expect(day({}, [checkIn('24 16:00'), checkOut('25 01:00')]).punches[1].marks).toEqual(['AFTER_TIME']);
    expect(day(SECOND, [checkIn('24 16:00'), checkOut('25 04:01')]).punches[1].marks).toEqual(['AFTER_TIME']);
  });

  it('up to an hour of work on leave does not wait, more does', () => {
    expect(short(day(SECOND, from('10:00', '16:00')))).toBe('DONE PRESENT LEAVE');
    const more = day(SECOND, from('10:00', '16:01'));
    expect(short(more)).toBe('DONE PRESENT LEAVE waits');
    expect(more).toMatchObject({ cameOnLeave: true, workedMinutes: 301 });
    const twice = day(SECOND, [...from('10:00', '15:30'), ...from('18:00', '19:00')]);
    expect(short(twice)).toBe('DONE PRESENT LEAVE waits');
    expect(twice.workedMinutes).toBe(330);
  });

  it('where HR marks the day, and where nobody has to check in', () => {
    const marks = { ...FIRST, way: 'HR_MARKS' as const };
    expect(short(day(marks, [], '24 14:59'))).toBe('TO_BE_MARKED');
    expect(short(day(marks, [], '24 15:00'))).toBe('TO_BE_MARKED waits');
    const free = { ...SECOND, way: 'NOT_NEEDED' as const };
    expect(short(day(free, [], '24 09:59'))).toBe('STARTS_LATER');
    expect(short(day(free, [], '24 10:00'))).toBe('DONE PRESENT LEAVE');
  });

  it('a rest at the end or the start of the shift: the halves meet in the middle of the work', () => {
    const lastHour = day(SECOND, from('10:00', '14:00'), '24 14:00:00.001', {}, shift('10:00', '19:00', '18:00', '19:00'));
    expect(short(lastHour)).toBe('DONE PRESENT LEAVE');
    expect(lastHour).toMatchObject({ workedMinutes: 240, earlyMinutes: 0 });
    const firstHour = day(FIRST, from('15:00', '19:00'), '26 12:00', {}, shift('10:00', '19:00', '10:00', '11:00'));
    expect(short(firstHour)).toBe('DONE LEAVE PRESENT');
    expect(firstHour).toMatchObject({ workedMinutes: 240, lateMinutes: 0 });
  });

  it('only the check-out has arrived: not complete until the check-in is there', () => {
    expect(short(day(SECOND, [checkOut('24 14:00')], '24 15:00'))).toBe('NOT_COMPLETE waits');
    expect(short(day(SECOND, from('10:00', '14:00'), '24 15:00'))).toBe('DONE PRESENT LEAVE');
  });

  it('a night: the halves meet after midnight', () => {
    const night = shift('22:00', '06:00', null, null, 10);
    expect(day(FIRST, [checkIn('25 02:10'), checkOut('25 06:00')], '26 12:00', {}, night).lateMinutes).toBe(0);
    expect(day(FIRST, [checkIn('25 02:11'), checkOut('25 06:00')], '26 12:00', {}, night)).toMatchObject({ first: 'LEAVE', second: 'PRESENT', lateMinutes: 11, workedMinutes: 229 });
    expect(short(day(SECOND, [checkIn('24 22:00')], '25 09:59', {}, night))).toBe('NOT_CHECKED_OUT');
    expect(clock(day(SECOND, [checkIn('24 22:00')], '25 10:00:00.001', {}, night).closedAt)).toBe('25 02:00');
  });
});

describe('leave on the whole day', () => {
  const mixed = { leave: { first: LEAVE, second: UNPAID } };

  it('nobody came: done, and nobody has to look at it', () => {
    for (const way of ['PHONE', 'HR_MARKS', 'NOT_NEEDED'] as const) expect(short(day({ ...mixed, way }, [], '24 00:00'))).toBe('DONE LEAVE UNPAID_LEAVE');
    const coming = day(mixed, [], '23 12:00');
    expect(short(coming)).toBe('COMING');
    expect(coming).toMatchObject({ leave: mixed.leave, workFrom: null, workTo: null });
  });

  it('somebody came: the hours count, and the day waits until HR keeps it', () => {
    const came = from('10:00', '19:00');
    const worked = day(WHOLE, came);
    expect(short(worked)).toBe('DONE LEAVE LEAVE waits');
    expect(worked).toMatchObject({ cameOnLeave: true, workedMinutes: 480, lateMinutes: 0, earlyMinutes: 0 });
    expect(short(day(WHOLE, came, '26 12:00', { kept: [keptAt()] }))).toBe('DONE LEAVE LEAVE');
  });

  it('the last time for the check-out: 12 hours after the check-in, never before that of the shift', () => {
    expect(clock(day(WHOLE, [checkIn('24 10:30')], '24 12:00').checkOutUntil)).toBe('24 23:00');
    expect(clock(day(WHOLE, [checkIn('24 12:00')], '24 13:00').checkOutUntil)).toBe('25 00:00');
    expect(short(day(WHOLE, [checkIn('24 12:00')], '24 20:00'))).toBe('WORKING');
    expect(short(day(WHOLE, [checkIn('24 12:00')], '25 12:00'))).toBe('NOT_COMPLETE waits');
  });
});

describe('what else decides about the day', () => {
  it('before attendance: the leave shows, from the day itself on', () => {
    expect(short(day({ ...FIRST, attendance: false }, []))).toBe('NO_ATTENDANCE LEAVE');
    expect(short(day({ ...WHOLE, attendance: false }, from('10:00', '19:00')))).toBe('NO_ATTENDANCE LEAVE LEAVE');
    expect(short(day({ ...WHOLE, attendance: false }, [], '23 12:00'))).toBe('NO_ATTENDANCE');
  });

  it('no shift: a whole day of leave is done, half a day still waits for a shift', () => {
    expect(short(day(WHOLE, [], '26 12:00', {}, 'NO_SHIFT'))).toBe('DONE LEAVE LEAVE');
    expect(short(day(FIRST, [], '26 12:00', {}, 'NO_SHIFT'))).toBe('NO_SHIFT waits');
    expect(short(day(FIRST, from('10:00', '14:00'), '26 12:00', {}, 'NO_SHIFT'))).toBe('DONE LEAVE waits');
  });

  it('leave moves no check-in to another day', () => {
    const night = shift('22:00', '06:00');
    const taps = [checkIn('23 21:00'), checkOut('24 02:30'), checkIn('24 03:00'), checkOut('24 09:00'), checkIn('24 23:00'), checkOut('25 07:00')];
    const placed = (leave: Partial<WorkDay>) => punchesByDay(['22', '23', '24', '25', '26'].map((one) => workDay(one, night, leave)), taps, 'Asia/Kolkata');
    for (const leave of [FIRST, SECOND, WHOLE]) expect(placed(leave)).toEqual(placed({}));
  });

  it('without leave the last time for the check-out is that of before', () => {
    const span = shiftSpan({ date: '2026-12-24', shift: SHIFT }, 'Asia/Kolkata')!;
    expect(workSpan(span, null)).toEqual({ from: span.from, to: span.to });
    for (const lastIn of [null, span.from, span.to - 1, span.to, span.to + 1]) expect(lastCheckOut(span, lastIn, workSpan(span, null))).toBe(lastCheckOut(span, lastIn));
  });
});

describe('what HR says about a day with leave', () => {
  const worked = from('10:00', '19:00');

  it('a result for the half that is not leave', () => {
    const present = day(SECOND, [], '26 12:00', { corrections: [byHand('PRESENT', null)] });
    expect(short(present)).toBe('DONE PRESENT LEAVE');
    expect(present.corrected).toMatchObject({ result: { first: 'PRESENT', second: null }, lookAgain: null });
  });

  it('never for a half on leave, and never without one for the other', () => {
    const [half, none] = [day(SECOND, []), day({}, [])];
    expect(whyNoResult(half, { first: 'PRESENT', second: null })).toBeNull();
    expect(whyNoResult(half, { first: 'PRESENT', second: 'PRESENT' })).toBe('This is leave. Take the leave back first.');
    expect(whyNoResult(half, { first: null, second: null })).toBe('Choose a result for both halves of this day.');
    expect(whyNoResult(none, { first: 'PRESENT', second: null })).toBe('Choose a result for both halves of this day.');
    expect(whyNoResult(none, { first: 'PRESENT', second: 'ABSENT' })).toBeNull();
  });

  it('leave that came after the result: HR looks at the day again', () => {
    const before = basisOf(workDay('24', SHIFT));
    expect(before).not.toHaveProperty('leave');
    const corrections = [byHand('ABSENT', 'ABSENT', '25 10:00', { basis: before })];
    expect(day(SECOND, [], '26 12:00', { corrections })).toMatchObject({ first: 'ABSENT', second: 'ABSENT', waitingForHr: true, corrected: { lookAgain: 'DAY_CHANGED' } });
    expect(day({}, [], '26 12:00', { corrections })).toMatchObject({ waitingForHr: false, corrected: { lookAgain: null } });
  });

  it('a half that is no leave any more goes by the work', () => {
    const corrections = [byHand('PRESENT', null, '25 10:00', { basis: basisOf(workDay('24', SHIFT, SECOND)) })];
    expect(day({}, [], '26 12:00', { corrections })).toMatchObject({ first: 'PRESENT', second: 'ABSENT', waitingForHr: true, corrected: { lookAgain: 'DAY_CHANGED' } });
  });

  it('work on leave waits also with a result for the other half, until HR keeps the day', () => {
    const result = byHand('PRESENT', null, '25 11:00');
    expect(day(SECOND, worked, '26 12:00', { corrections: [result] }).waitingForHr).toBe(true);
    // Before or after the result.
    for (const when of ['25 10:00', '25 12:00']) expect(day(SECOND, worked, '26 12:00', { corrections: [result], kept: [keptAt(when)] }).waitingForHr).toBe(false);
  });

  it('keeping the day ends with other leave, or with times typed after it', () => {
    const kept = (basis: WorkDay) => [keptAt('25 12:00', { basis: basisOf(basis) })];
    expect(day(WHOLE, worked, '26 12:00', { kept: kept(workDay('24', SHIFT, SECOND)) }).waitingForHr).toBe(true);
    const typedBefore = typed('24 10:00', '24 19:00', '25 10:00', { basis: basisOf(workDay('24', SHIFT)) });
    expect(day(WHOLE, [], '26 12:00', { corrections: [typedBefore] }).waitingForHr).toBe(true);
    expect(day(WHOLE, [], '26 12:00', { corrections: [typedBefore], kept: [keptAt('25 12:00')] })).toMatchObject({ waitingForHr: false, corrected: { lookAgain: null } });
    expect(day(WHOLE, [], '26 12:00', { corrections: [typed('24 10:00', '24 19:00', '25 13:00')], kept: [keptAt('25 12:00')] }).waitingForHr).toBe(true);
  });

  it('only work on leave that is settled can be kept, and once', () => {
    expect(whyNotKept(day(WHOLE, worked))).toBeNull();
    expect(whyNotKept(day(WHOLE, []))).not.toBeNull();
    expect(whyNotKept(day(WHOLE, worked, '26 12:00', { kept: [keptAt()] }))).not.toBeNull();
    // They forgot to check out: first the end, then the leave.
    expect(whyNotKept(day(SECOND, [checkIn('24 10:00'), checkOut('24 17:00'), checkIn('24 17:30')]))).not.toBeNull();
  });

  it('the history names only the half that HR set', () => {
    const line = { ...byHand('PRESENT', null), basis: basisOf(workDay('24', SHIFT, SECOND)) } as Parameters<typeof correctionChanges>[0];
    const without = day(SECOND, []);
    expect(correctionChanges(line, without, 'Asia/Kolkata')).toEqual([{ field: 'firstHalf', from: 'ABSENT', to: 'PRESENT' }]);
    expect(undoneChanges(line, without, 'Asia/Kolkata')).toEqual([{ field: 'firstHalf', from: 'PRESENT', to: 'ABSENT' }]);
  });
});

describe('the numbers with leave', () => {
  const days = [day({ leave: { first: LEAVE, second: UNPAID } }, []), day(FIRST, from('15:00', '19:00')), day(FIRST, []), day(FIRST, [], '26 12:00', {}, 'NO_SHIFT')];

  it('half a day for each half, in the month and in the report', () => {
    expect(countDays(days.map(monthDay))).toEqual({ waiting: 2, late: 0, absent: 0.5, leave: 1.5, unpaidLeave: 0.5 });
    expect(totalsOf(days)).toMatchObject({ present: 0.5, absent: 0.5, leave: 1.5, unpaidLeave: 0.5, open: 1 });
    expect(monthDay(days[0]).leave).toEqual({ first: LEAVE, second: UNPAID });
  });

  it.each<[string, Day, ReturnType<typeof placeOf>]>([
    ['a whole day, paid or not', days[0], 'ON_LEAVE'],
    ['a whole day to come', day(WHOLE, [], '23 12:00'), 'ON_LEAVE'],
    ['a whole day, and they came', day(WHOLE, [checkIn('24 10:00')], '24 12:00'), 'IN'],
    ['the first half, before the work', day(FIRST, [], '24 11:00'), 'STARTS_LATER'],
    ['the first half, and nobody came', days[2], 'NOT_IN'],
    ['before attendance', day({ ...WHOLE, attendance: false }, []), null],
  ])('where they stand: %s', (_name, one, place) => expect(placeOf(one)).toBe(place));

  it('nobody forgets the check-out on a whole day of leave', () => {
    const now = { now: at('26 12:00'), timeZone: 'Asia/Kolkata' };
    expect(forgotCheckOut(day(WHOLE, [checkIn('24 10:00')]), now)).toBe(false);
    expect(forgotCheckOut(day(SECOND, [checkIn('24 10:00')]), now)).toBe(true);
  });

  it('the wait begins with the work that is left', () => {
    const clock = { now: at('26 12:00'), timeZone: 'Asia/Kolkata', firstDay: '2026-11-01', today: '2026-12-26' };
    const since = (one: Day) => waitingDays([one], [], clock).map((line) => line.since);
    expect(since(day({ ...FIRST, way: 'HR_MARKS' }, []))).toEqual([at('24 15:00')]);
    // They checked in and out before the work, and missed all of it.
    expect(since(day(SECOND, from('08:00', '09:00')))).toEqual([at('24 15:00')]);
    expect(since(day(WHOLE, []))).toEqual([]);
  });
});
