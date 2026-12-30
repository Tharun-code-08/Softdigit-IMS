import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { accepted, at, byHand, checkIn, checkOut, confirmedAt, dayOf, GENERAL, MAIN, NIGHT, rejected, SECOND, shift, typed, workDay } from './attendance.testing';
import { basisOf, withRequests, type Correction, type HandResult } from './corrections';
import type { Day } from './day-result';
import type { PunchFacts } from './punch';
import type { WorkDay } from './punch-days';

/** "DONE PRESENT PRESENT waits" */
const short = ({ state, first, second, waitingForHr }: Day) => [state, first, second, waitingForHr && 'waits'].filter(Boolean).join(' ');
const minutes = ({ workedMinutes, lateMinutes, earlyMinutes, extraMinutes }: Day) => [workedMinutes, lateMinutes, earlyMinutes, extraMinutes];
/** An instant as India's clocks show it: "24 18:00". */
const clock = (iso: string | null) => iso && new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(8, 16).replace('T', ' ');
const ends = (day: Day) => [clock(day.checkIn), clock(day.checkOut)];

type What = Parameters<typeof workDay>[1];
type More = Parameters<typeof dayOf>[4] & { day?: Partial<WorkDay>; now?: string };
/** 24 December with this shift or kind, between days off, at noon of the 26th. */
const day = (what: What, punches: PunchFacts[], corrections: NonNullable<More['corrections']>, { now = '26 12:00', day: more, ...rest }: More = {}) =>
  dayOf('24', ['22', '23', '24', '25', '26'].map((one) => workDay(one, one === '24' ? what : 'OFF', one === '24' ? more : {})), punches, now, { corrections, ...rest });

/** 9 hours without a rest. */
const PLAIN = shift('09:00', '18:00');
const [IN, OUT] = [checkIn('24 09:00'), checkOut('24 18:00')];
/** 09:30 to 12:00 and 13:00 to 18:00. */
const WITH_BREAK = [checkIn('24 09:30'), checkOut('24 12:00'), checkIn('24 13:00'), OUT];
const OUTSIDE = { marks: ['OUTSIDE' as const] };
/** The check-in after the first break was forgotten: the work until 13:00 is not in the minutes. */
const TWO_OUTS_IN_THE_MIDDLE = [IN, checkOut('24 10:00'), checkOut('24 13:00'), checkIn('24 14:00'), OUT];

describe('a typed check-in', () => {
  it('takes the place of the first one: the person is not late any more', () => {
    const result = day(GENERAL, [checkIn('24 09:25'), OUT], [typed('24 09:00', null)]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(ends(result)).toEqual(['24 09:00', '24 18:00']);
    expect(minutes(result)).toEqual([480, 0, 0, 0]);
  });

  it.each([
    ['earlier: the first work starts at it, and the break stays', '09:00', 180 + 300, 0],
    ['later: the work before it is dropped', '10:00', 120 + 300, 60],
    ['in the break: the work before the break is dropped, and the first work starts at it', '12:30', 330, 210],
    ['at the moment of the way out', '12:00', 360, 180],
    ['in the last work', '14:00', 240, 300],
  ])('%s', (_, time, worked, late) => {
    const result = day(PLAIN, WITH_BREAK, [typed(`24 ${time}`, null)]);
    expect(ends(result)).toEqual([`24 ${time}`, '24 18:00']);
    expect(minutes(result)).toEqual([worked, late, 0, 0]);
    // Only a half that was missed is left for HR.
    expect(result.waitingForHr).toBe(result.first === 'ABSENT');
  });

  it('with only a check-out of the phone: the day is whole', () => {
    const result = day(GENERAL, [OUT], [typed('24 09:00', null)]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([480, 0, 0, 0]);
  });

  it('forgot to check in, and went for a break: the break stays', () => {
    expect(minutes(day(PLAIN, [checkOut('24 12:00'), checkIn('24 13:00'), OUT], [typed('24 09:00', null)]))).toEqual([480, 0, 0, 0]);
  });

  it('tapped "out" instead of "in" in the same minute: that check-out is no end', () => {
    const result = day(GENERAL, [checkOut('24 09:00:20'), OUT], [typed('24 09:00', null)]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([480, 0, 0, 0]);
  });

  it('has the check-out of the phone after it, also when nobody checked out the day before', () => {
    const days = ['22', '23', '24', '25', '26'].map((one) => workDay(one, one === '23' || one === '24' ? GENERAL : 'OFF'));
    const punches = [checkIn('23 14:00'), checkIn('24 09:01', { refused: true, ...OUTSIDE }), checkOut('24 13:05')];
    const result = dayOf('24', days, punches, '24 13:10', { corrections: [typed('24 09:00', null, '24 12:00')] });
    expect(result).toMatchObject({ state: 'WORKING', workedMinutes: 240 });
    expect(ends(result)).toEqual(['24 09:00', '24 13:05']);
  });

  it('on a day off, with the check-out after midnight', () => {
    const result = day('OFF', [checkOut('25 02:00')], [typed('24 22:00', null)]);
    expect(short(result)).toBe('DONE OFF OFF');
    expect(ends(result)).toEqual(['24 22:00', '25 02:00']);
    expect(minutes(result)).toEqual([240, 0, 0, 0]);
  });

  it('takes the place of two check-ins in a row', () => {
    const result = day(GENERAL, [IN, checkIn('24 09:30', OUTSIDE), OUT], [typed('24 08:30', null)]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([510, 0, 0, 30]);
  });
});

describe('times that HR kept', () => {
  const basis = basisOf(workDay('24', GENERAL));
  /** The same times and words each time, as "Keep it" writes them. */
  const line = (id: string, when: string, by: string | null, undoneAt: Date | null = null) => {
    const request = by === null ? null : { checkIn: at('24 09:00'), checkOut: null, by, at: at(when), comment: null, kept: false };
    return { basis, ...typed('24 09:00', null, when, { id, undoneAt }), request } as Correction;
  };
  const cameFrom = (...lines: Correction[]) => withRequests(lines).map((one) => one.kind === 'TIMES' && one.request && [one.request.by, one.request.kept]);

  it('come from the newest request before them that was not undone', () => {
    const [meena, kavya] = [line('1', '25 10:00', 'Meena'), line('2', '25 11:00', 'Kavya')];
    expect(cameFrom(meena, kavya, line('3', '25 12:00', null))).toEqual([['Meena', false], ['Kavya', false], ['Kavya', true]]);
    expect(cameFrom(meena, line('2', '25 11:00', 'Kavya', at('25 11:30')), line('3', '25 12:00', null))[2]).toEqual(['Meena', true]);
    expect(cameFrom(line('1', '25 10:00', 'Meena', at('25 11:30')), line('3', '25 12:00', null))[1]).toBeNull();
    // Older than the request, or with other words: typed by HR.
    expect(cameFrom(line('0', '25 09:00', null), meena, { ...line('3', '25 12:00', null), reason: 'Seen at work' })).toEqual([null, ['Meena', false], null]);
  });
});

describe('a typed check-out', () => {
  it('closes an open check-in, and there is no automatic end', () => {
    const result = day(GENERAL, [IN], [typed(null, '24 17:00')]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(result.closedAt).toBeNull();
    expect(ends(result)).toEqual(['24 09:00', '24 17:00']);
    expect(minutes(result)).toEqual([420, 0, 60, 0]);
  });

  it.each([
    ['later: the last work ends at it, and the break stays', '19:00', 150 + 360, 0, 30],
    ['earlier: the work after it is dropped', '17:00', 150 + 240, 60, 0],
    ['in the break: the work after the break is dropped, and the last work ends at it', '12:30', 180, 330, 0],
    ['at the moment of the way back in', '13:00', 210, 300, 0],
    ['in the first work', '11:00', 90, 420, 0],
  ])('%s', (_, time, worked, early, extra) => {
    const result = day(PLAIN, WITH_BREAK, [typed(null, `24 ${time}`)]);
    expect(ends(result)).toEqual(['24 09:30', `24 ${time}`]);
    expect(minutes(result)).toEqual([worked, 30, early, extra]);
    expect(result.waitingForHr).toBe(result.second === 'ABSENT');
  });

  it('closes the check-in after the break', () => {
    expect(minutes(day(PLAIN, WITH_BREAK.slice(0, 3), [typed(null, '24 18:00')]))).toEqual([150 + 300, 30, 0, 0]);
  });

  it('takes the place of two check-outs in a row', () => {
    const result = day(GENERAL, [IN, checkOut('24 17:00'), OUT], [typed(null, '24 18:30')]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([510, 0, 0, 30]);
  });

  it('counts before a time HR confirmed, also when a check-out came later', () => {
    const confirmed = confirmedAt('24 18:00', '25 08:00');
    for (const punches of [[IN], [IN, checkOut('24 18:20', { receivedAt: at('25 09:00') })]]) {
      const result = day(GENERAL, punches, [typed(null, '24 16:00')], { confirmed });
      expect(result).toMatchObject({ closedAt: null, waitingForHr: false, workedMinutes: 360, earlyMinutes: 120 });
    }
  });

  it('while the shift goes on: the day is still open, as after any check-out', () => {
    expect(short(day(GENERAL, [IN], [typed(null, '24 15:00', '24 15:30')], { now: '24 16:00' }))).toBe('WORKING');
    expect(short(day(GENERAL, [IN], [typed(null, '24 15:00', '24 15:30')], { now: '24 18:00' }))).toBe('DONE PRESENT PRESENT');
  });
});

describe('both times typed', () => {
  it('without any check-in they are the work of the day', () => {
    expect(short(day(GENERAL, [], []))).toBe('DONE ABSENT ABSENT waits');
    const result = day(GENERAL, [], [typed('24 09:25', '24 17:00')]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([395, 25, 60, 0]);
    expect(result.punches).toEqual([]);
    expect(result.shop).toEqual(MAIN);
  });

  it('one half', () => {
    expect(short(day(GENERAL, [], [typed('24 14:00', '24 18:00')]))).toBe('DONE ABSENT PRESENT waits');
  });

  it('with check-ins: the breaks in the middle stay, and the list shows what the phone sent', () => {
    const result = day(PLAIN, WITH_BREAK, [typed('24 09:00', '24 19:00')]);
    expect(ends(result)).toEqual(['24 09:00', '24 19:00']);
    expect(minutes(result)).toEqual([180 + 360, 0, 0, 60]);
    expect(result.punches.map(({ id }) => id)).toEqual(WITH_BREAK.map(({ id }) => id));
  });

  it('the shop is where the person checked in, also when both of its check-ins were replaced', () => {
    expect(day(GENERAL, [checkIn('24 09:25', { shop: SECOND }), checkOut('24 17:00', { shop: SECOND })], [typed('24 09:00', '24 18:00')]).shop).toEqual(SECOND);
  });
});

describe('only one time, and the other end is missing: the day stays as open as it was', () => {
  const morning = [typed('24 09:00', null, '24 11:00')];

  it.each([
    ['24 12:00', 'WORKING', null],
    ['24 18:00', 'NOT_CHECKED_OUT', null],
    ['24 22:00', 'NOT_CHECKED_OUT', null],
    ['24 22:01', 'DONE PRESENT PRESENT waits', '24 18:00'],
  ])('a check-in, at %s: %s', (now, expected, closedAt) => {
    const result = day(GENERAL, [], morning, { now });
    expect(short(result)).toBe(expected);
    expect(clock(result.closedAt)).toBe(closedAt);
    expect(ends(result)).toEqual(['24 09:00', null]);
  });

  it('a day that was closed automatically is closed again with the typed check-in, and HR confirms the time', () => {
    const confirmed = confirmedAt('24 18:00', '25 11:00');
    const long = shift('08:00', '18:00');
    expect(day(long, [checkIn('24 08:40')], [typed('24 08:00', null)])).toMatchObject({ waitingForHr: true, workedMinutes: 600, lateMinutes: 0, extraMinutes: 0 });
    expect(day(long, [checkIn('24 08:40')], [typed('24 08:00', null)], { confirmed })).toMatchObject({ waitingForHr: false, workedMinutes: 600, extraMinutes: 120 });
  });

  it.each(['OFF', 'HOLIDAY', 'NO_SHIFT'] as const)('%s: not closed, not complete after 12 hours', (what) => {
    expect(short(day(what, [], morning, { now: '24 21:01' }))).toBe('NOT_COMPLETE waits');
  });

  it('a check-in at or after the end of the shift: not closed', () => {
    expect(short(day(GENERAL, [], [typed('24 18:30', null)], { now: '25 12:00' }))).toBe('NOT_COMPLETE waits');
    // The phone says that the person was still there after the shift.
    expect(short(day(GENERAL, [checkIn('24 18:30')], [typed('24 08:30', null)], { now: '25 12:00' }))).toBe('NOT_COMPLETE waits');
  });

  it('a check-out, and the check-in under it is rejected later: not complete, never absent', () => {
    const correction = typed(null, '24 18:00');
    const result = day(GENERAL, [{ ...IN, ...rejected('25 11:00') }], [correction]);
    expect(short(result)).toBe('NOT_COMPLETE waits');
    expect(ends(result)).toEqual([null, '24 18:00']);
    expect(short(day('OFF', [{ ...IN, ...rejected('25 11:00') }], [correction]))).toBe('NOT_COMPLETE waits');
    // Also while the shift goes on.
    expect(day(GENERAL, [{ ...IN, ...rejected('24 16:00') }], [typed(null, '24 15:00', '24 15:30')], { now: '24 17:00' }).waitingForHr).toBe(true);
  });
});

describe('typed times count for every way of checking in and every kind of day', () => {
  it.each(['HR_MARKS', 'NOT_NEEDED'] as const)('%s: worked out as always', (way) => {
    const result = day(GENERAL, [], [typed('24 09:25', '24 17:00')], { day: { way } });
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([395, 25, 60, 0]);
    expect(short(day(GENERAL, [], [typed('24 14:00', '24 18:00')], { day: { way } }))).toBe('DONE ABSENT PRESENT waits');
  });

  it('one time where HR marks the day: still to be marked. Where no check-in is needed: still present. Both wait, and nothing is closed', () => {
    for (const correction of [typed('24 09:25', null), typed(null, '24 17:00')]) {
      const [marked, free] = (['HR_MARKS', 'NOT_NEEDED'] as const).map((way) => day(GENERAL, [], [correction], { day: { way } }));
      expect(short(marked)).toBe('TO_BE_MARKED waits');
      expect(short(free)).toBe('DONE PRESENT PRESENT waits');
      for (const result of [marked, free]) expect(result).toMatchObject({ closedAt: null, workedMinutes: 0, lateMinutes: 0 });
    }
  });

  it('one time, and the phone sent the other one although nobody had to: whole, and HR decides about that one', () => {
    const old = checkOut('24 18:00', { marks: ['NOT_BY_PHONE'] });
    const both = (punch: PunchFacts) => day(GENERAL, [punch], [typed('24 09:00', null)], { day: { way: 'HR_MARKS' } });
    expect(short(both(old))).toBe('DONE PRESENT PRESENT waits');
    expect(short(both({ ...old, ...accepted('25 11:00') }))).toBe('DONE PRESENT PRESENT');
  });

  it.each(['OFF', 'HOLIDAY'] as const)('%s: the minutes count, the halves stay', (kind) => {
    const result = day(kind, [], [typed('24 09:00', '24 18:00')]);
    expect(short(result)).toBe(`DONE ${kind} ${kind}`);
    expect(minutes(result)).toEqual([540, 0, 0, 60]);
  });

  it('no shift: the minutes count, but the day still has no result, so HR looks at it', () => {
    const result = day('NO_SHIFT', [], [typed('24 09:00', '24 18:00')]);
    expect(short(result)).toBe('DONE waits');
    expect(minutes(result)).toEqual([540, 0, 0, 60]);
  });

  it('typed times that touch neither half: HR looks at it, as at any day that is absent', () => {
    expect(short(day(GENERAL, [], [typed('24 19:00', '24 20:00')]))).toBe('DONE ABSENT ABSENT waits');
  });
});

describe('a result by hand', () => {
  it('wins over the halves; times and minutes stay as they are', () => {
    const result = day(GENERAL, [checkIn('24 09:25'), checkOut('24 17:00')], [byHand('PRESENT', 'UNPAID_LEAVE')]);
    expect(short(result)).toBe('DONE PRESENT UNPAID_LEAVE');
    expect(ends(result)).toEqual(['24 09:25', '24 17:00']);
    expect(minutes(result)).toEqual([395, 25, 60, 0]);
    expect(minutes(day(GENERAL, [checkIn('24 09:25'), checkOut('24 17:00')], [byHand('ABSENT')]))).toEqual([395, 25, 60, 0]);
  });

  it.each<[string, What, PunchFacts[], Partial<WorkDay>, string]>([
    ['absent', GENERAL, [], {}, 'DONE ABSENT ABSENT waits'],
    ['to be marked by HR', GENERAL, [], { way: 'HR_MARKS' }, 'TO_BE_MARKED waits'],
    ['no shift', 'NO_SHIFT', [], {}, 'NO_SHIFT waits'],
    ['no shift, in and out', 'NO_SHIFT', [IN, OUT], {}, 'DONE waits'],
    ['not complete', GENERAL, [OUT], {}, 'NOT_COMPLETE waits'],
  ])('settles a day without a result: %s', (_, what, punches, more, before) => {
    expect(short(day(what, punches, [], { day: more }))).toBe(before);
    for (const half of ['PRESENT', 'ABSENT', 'UNPAID_LEAVE'] as const) expect(short(day(what, punches, [byHand(half)], { day: more }))).toBe(`DONE ${half} ${half}`);
  });

  it('settles the check-ins of the day', () => {
    for (const punches of [[checkIn('24 09:00', OUTSIDE), OUT], [IN, checkIn('24 09:30'), OUT], TWO_OUTS_IN_THE_MIDDLE]) {
      expect(day(GENERAL, punches, []).waitingForHr).toBe(true);
      expect(short(day(GENERAL, punches, [byHand('PRESENT')]))).toBe('DONE PRESENT PRESENT');
    }
  });

  describe('never settles an end time', () => {
    const present = [byHand('PRESENT')];

    it('closed automatically: waits until HR confirms a time or types one', () => {
      const result = day(shift('09:00', '19:00'), [IN], present);
      expect(result).toMatchObject({ state: 'DONE', waitingForHr: true, workedMinutes: 600, extraMinutes: 0 });
      expect(clock(result.closedAt)).toBe('24 19:00');
      expect(day(shift('09:00', '19:00'), [IN], present, { confirmed: confirmedAt('24 19:00', '25 11:00') })).toMatchObject({ waitingForHr: false, extraMinutes: 120 });
      expect(day(shift('09:00', '19:00'), [IN], [...present, typed(null, '24 18:30', '25 11:00')])).toMatchObject({ first: 'PRESENT', waitingForHr: false, workedMinutes: 570, extraMinutes: 90 });
    });

    it('two times to choose from: waits', () => {
      const late = checkOut('24 18:20', { receivedAt: at('25 09:00') });
      const confirmed = confirmedAt('24 18:00', '25 08:00');
      expect(short(day(GENERAL, [IN, late], [byHand('ABSENT')], { confirmed }))).toBe('DONE ABSENT ABSENT waits');
      expect(short(day(GENERAL, [IN, { ...late, ...accepted('25 11:00') }], [byHand('ABSENT')], { confirmed }))).toBe('DONE ABSENT ABSENT');
    });

    it('two check-outs at the end: nobody knows which one was it', () => {
      const punches = [IN, checkOut('24 13:00'), OUT];
      const result = day(GENERAL, punches, present);
      expect(short(result)).toBe('DONE PRESENT PRESENT waits');
      expect([ends(result), minutes(result)]).toEqual([['24 09:00', '24 13:00'], [240, 0, 240, 0]]);
      // HR types the time, or rejects the one that is wrong.
      const typedOut = day(GENERAL, punches, [...present, typed(null, '24 18:00', '25 11:00')]);
      expect(short(typedOut)).toBe('DONE PRESENT PRESENT');
      expect(minutes(typedOut)).toEqual([480, 0, 0, 0]);
      expect(minutes(day(GENERAL, [IN, checkOut('24 13:00', rejected('25 11:00')), OUT], present))).toEqual([480, 0, 0, 0]);
      expect(day(GENERAL, [IN, checkOut('24 13:00', rejected('25 11:00')), OUT], present).waitingForHr).toBe(false);
    });

    it('closed with a typed check-in: waits too', () => {
      expect(day(GENERAL, [], [typed('24 09:00', null), byHand('PRESENT', 'PRESENT', '25 11:00')])).toMatchObject({ state: 'DONE', waitingForHr: true });
    });

    it.each(['HR_MARKS', 'NOT_NEEDED'] as const)('%s, and only a check-in is typed: waits until the check-out is there too', (way) => {
      const result = (...times: ReturnType<typeof typed>[]) => short(day(GENERAL, [], [...times, byHand('PRESENT', 'PRESENT', '25 11:00')], { day: { way } }));
      expect(result(typed('24 09:00', null))).toBe('DONE PRESENT PRESENT waits');
      expect(result(typed('24 09:00', '24 18:00'))).toBe('DONE PRESENT PRESENT');
      expect(result(typed(null, '24 18:00'))).toBe('DONE PRESENT PRESENT');
      // One of the phone, which nobody needed.
      expect(short(day(GENERAL, [checkIn('24 09:00', { marks: ['NOT_BY_PHONE'] })], [byHand('PRESENT')], { day: { way } }))).toBe('DONE PRESENT PRESENT');
    });

    it('an open check-in on a day that is not closed automatically: waits once its last time is over', () => {
      const early = [byHand('PRESENT', 'PRESENT', '24 12:00')];
      expect(short(day('OFF', [IN], early, { now: '24 21:00' }))).toBe('DONE PRESENT PRESENT');
      expect(short(day('OFF', [IN], early, { now: '24 21:01' }))).toBe('DONE PRESENT PRESENT waits');
    });
  });

  it('while the person still works: done, and no early or extra minutes yet', () => {
    const early = [byHand('PRESENT', 'PRESENT', '24 17:20')];
    const long = shift('08:00', '20:00');
    const result = day(long, [checkIn('24 08:00'), checkOut('24 17:10')], early, { now: '24 17:30' });
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([550, 0, 0, 0]);
    // The end of the day still opens later.
    expect(day(GENERAL, [IN], [byHand('PRESENT', 'PRESENT', '24 12:00')], { now: '24 22:00' }).waitingForHr).toBe(false);
    expect(day(GENERAL, [IN], [byHand('PRESENT', 'PRESENT', '24 12:00')], { now: '24 22:01' }).waitingForHr).toBe(true);
  });
});

describe('waiting for HR after typed times', () => {
  const doubtfulOut = checkOut('24 18:00', OUTSIDE);
  const waits = (punches: PunchFacts[], ...corrections: Parameters<typeof day>[2]) => day(GENERAL, punches, corrections).waitingForHr;

  it('both: no, whatever stands between them', () => {
    const middle = [IN, checkOut('24 12:00', OUTSIDE), checkIn('24 13:00', OUTSIDE), checkIn('24 13:10'), doubtfulOut];
    expect(waits(middle)).toBe(true);
    expect(waits(middle, typed('24 09:00', '24 18:00'))).toBe(false);
  });

  it('one: only while a check-in that still counts is to check', () => {
    expect(waits([IN, doubtfulOut], typed('24 08:55', null))).toBe(true);
    expect(waits([IN, { ...doubtfulOut, ...accepted('25 11:00') }], typed('24 08:55', null))).toBe(false);
    // The typed time took its place, or it was dropped.
    expect(waits([IN, doubtfulOut], typed(null, '24 18:00'))).toBe(false);
    expect(waits([checkIn('24 09:00', OUTSIDE), OUT], typed('24 08:55', null))).toBe(false);
    expect(waits([checkIn('24 09:00', OUTSIDE), checkOut('24 12:00', OUTSIDE), checkIn('24 13:00'), OUT], typed('24 12:30', null))).toBe(false);
    expect(waits([checkIn('24 09:00', OUTSIDE), OUT], typed(null, '24 18:00'))).toBe(true);
  });

  it('one: while the other end is not settled', () => {
    // Which of the two check-outs was the end?
    expect(waits([IN, checkOut('24 17:00'), OUT], typed('24 08:55', null))).toBe(true);
    // A check-out before the first check-in: when did the work start?
    expect(waits([checkOut('24 08:00'), IN, OUT], typed(null, '24 18:30'))).toBe(true);
    // Two times to choose from.
    const late = checkOut('24 18:20', { receivedAt: at('25 09:00') });
    expect(day(GENERAL, [IN, late], [typed('24 08:55', null)], { confirmed: confirmedAt('24 18:00', '25 08:00') }).waitingForHr).toBe(true);
  });

  it('one or both: while a second check-out in the middle hides time that was worked, until HR rejects one or sets the result', () => {
    for (const times of [typed('24 08:55', null), typed(null, '24 18:05'), typed('24 09:00', '24 18:00')]) {
      expect(waits(TWO_OUTS_IN_THE_MIDDLE, times)).toBe(true);
      expect(waits(TWO_OUTS_IN_THE_MIDDLE, times, byHand('PRESENT', 'PRESENT', '25 11:00'))).toBe(false);
    }
    const [first, wrong, ...others] = TWO_OUTS_IN_THE_MIDDLE;
    expect(day(GENERAL, [first, { ...wrong, ...rejected('25 11:00') }, ...others], [typed('24 08:55', null)])).toMatchObject({ workedMinutes: 485, waitingForHr: false });
  });

  it('one: no, when a check-in in the middle was left out', () => {
    expect(waits([IN, checkIn('24 09:30'), OUT], typed(null, '24 18:30'))).toBe(false);
  });
});

describe('HR looks again', () => {
  const again = (result: Day) => [result.corrected?.lookAgain, result.waitingForHr];
  const all = [typed('24 09:00', '24 18:00'), typed('24 09:00', null), byHand('PRESENT')];

  describe('a check-in arrived after the correction', () => {
    const arrived = (when: string, more: Partial<PunchFacts> = {}) => [checkIn('24 09:10', { receivedAt: at(when), ...more }), OUT];

    it.each(all)('after correction %#: yes', (correction) => {
      expect(again(day(GENERAL, arrived('25 10:00:00.001'), [correction]))).toEqual(['NEW_CHECK_IN', true]);
      // It was there already.
      expect(again(day(GENERAL, arrived('25 10:00'), [correction]))).toEqual([null, false]);
    });

    it('the corrected times and the result still count', () => {
      expect(ends(day(GENERAL, arrived('25 11:00'), [typed('24 09:00', '24 17:00')]))).toEqual(['24 09:00', '24 17:00']);
      expect(short(day(GENERAL, arrived('25 11:00'), [byHand('ABSENT')]))).toBe('DONE ABSENT ABSENT waits');
    });

    it('also when the photo showed another face after it, and not when it had before', () => {
      const marked = (when: string) => [checkIn('24 09:00', { marks: ['FACE_DIFFERENT'], refused: true, faceAt: at(when) }), OUT];
      expect(again(day(GENERAL, marked('25 11:00'), [byHand('PRESENT')]))).toEqual(['NEW_CHECK_IN', true]);
      expect(again(day(GENERAL, marked('25 09:00'), [byHand('PRESENT')]))).toEqual([null, false]);
    });

    it('also a check-out, a refused one, and one that HR has decided about', () => {
      const [came] = arrived('25 11:00');
      expect(again(day(GENERAL, [IN, checkOut('24 18:00', { receivedAt: at('25 11:00') })], [byHand('PRESENT')]))).toEqual(['NEW_CHECK_IN', true]);
      expect(again(day(GENERAL, [{ ...came, refused: true, ...OUTSIDE }], [byHand('PRESENT')]))).toEqual(['NEW_CHECK_IN', true]);
      for (const decided of [accepted('25 12:00'), rejected('25 12:00')]) expect(again(day(GENERAL, [{ ...came, ...decided }, OUT], [byHand('PRESENT')]))).toEqual(['NEW_CHECK_IN', true]);
    });
  });

  it('HR decides about a check-in that was there before: nothing new came', () => {
    const doubtful = checkIn('24 09:25', OUTSIDE);
    for (const decided of [accepted('25 12:00'), rejected('25 12:00')]) {
      const punches = [{ ...doubtful, ...decided }, OUT];
      for (const correction of all) expect(again(day(GENERAL, punches, [correction]))).toEqual([null, false]);
      expect(minutes(day(GENERAL, punches, [typed('24 09:00', null)]))).toEqual([480, 0, 0, 0]);
    }
    // A refused one that HR accepts brings its break.
    const refused = checkOut('24 12:00', { refused: true, ...OUTSIDE });
    const back = checkIn('24 13:00');
    expect(day(PLAIN, [IN, refused, back, OUT], [typed('24 09:00', '24 18:00')]).workedMinutes).toBe(540);
    expect(day(PLAIN, [IN, { ...refused, ...accepted('25 09:00') }, back, OUT], [typed('24 09:00', '24 18:00')])).toMatchObject({ workedMinutes: 480, waitingForHr: false });
  });

  describe('HR made a check-in count after the correction', () => {
    const came = (more: Partial<PunchFacts>) => [checkIn('24 09:00', { refused: true, ...OUTSIDE, ...more }), checkOut('24 18:00', { refused: true, ...OUTSIDE, ...more })];

    it('that was refused at the door: yes, or somebody who worked would stay absent', () => {
      expect(again(day(GENERAL, came({}), [byHand('ABSENT')]))).toEqual([null, false]);
      const result = day(GENERAL, came(accepted('25 12:00')), [byHand('ABSENT')]);
      expect(result).toMatchObject({ first: 'ABSENT', workedMinutes: 480 });
      expect(again(result)).toEqual(['NEW_CHECK_IN', true]);
      // The typed end hides the check-out that counts now.
      expect(again(day(GENERAL, came(accepted('25 12:00')), [typed('24 09:00', '24 12:00')]))).toEqual(['NEW_CHECK_IN', true]);
      // The older result counts again.
      expect(again(day(GENERAL, came(accepted('25 12:00')), [byHand('ABSENT'), byHand('PRESENT', 'PRESENT', '25 13:00', { undoneAt: at('25 14:00') })]))).toEqual(['NEW_CHECK_IN', true]);
    });

    it('that HR had rejected before: yes, also when it was accepted twice', () => {
      const earlier = (...words: [string, 'ACCEPTED' | 'REJECTED'][]) => ({ earlier: words.map(([when, state]) => ({ state, at: at(when) })) });
      const punches = (...words: [string, 'ACCEPTED' | 'REJECTED'][]) => [checkIn('24 09:00', { ...accepted('25 12:00'), ...earlier(...words) }), OUT];
      expect(again(day(GENERAL, punches(['25 09:00', 'REJECTED']), [byHand('ABSENT')]))).toEqual(['NEW_CHECK_IN', true]);
      expect(again(day(GENERAL, punches(['25 11:00', 'ACCEPTED'], ['25 09:00', 'REJECTED']), [byHand('ABSENT')]))).toEqual(['NEW_CHECK_IN', true]);
      expect(again(day(GENERAL, punches(['25 09:30', 'ACCEPTED'], ['25 09:00', 'REJECTED']), [byHand('ABSENT')]))).toEqual([null, false]);
    });

    it('before the correction, or settled by one after it: no', () => {
      expect(again(day(GENERAL, came(accepted('25 09:00')), [byHand('ABSENT')]))).toEqual([null, false]);
      expect(again(day(GENERAL, came(accepted('25 12:00')), [byHand('ABSENT'), byHand('ABSENT', 'ABSENT', '25 13:00')]))).toEqual([null, false]);
    });
  });

  describe('times were typed after a result that takes the pay of work', () => {
    const times = typed('24 09:00', '24 18:00', '25 12:00');

    it.each(['ABSENT', 'UNPAID_LEAVE'] as const)('%s: the result stays, and the day waits', (half) => {
      for (const punches of [[], [checkIn('24 09:00', { receivedAt: at('25 11:00') }), checkOut('24 18:00', { receivedAt: at('25 11:00') })]]) {
        const result = day(GENERAL, punches, [byHand(half), times]);
        expect(result).toMatchObject({ state: 'DONE', first: half, second: half, workedMinutes: 480 });
        expect(again(result)).toEqual(['TIMES_AFTER_RESULT', true]);
        // Keeping the times says nothing about the result.
        expect(again(day(GENERAL, punches, [byHand(half), times, typed('24 09:00', '24 18:00', '25 13:00')]))).toEqual(['TIMES_AFTER_RESULT', true]);
      }
    });

    it('until HR keeps the result, sets another one, or undoes it', () => {
      expect(short(day(GENERAL, [], [byHand('ABSENT'), times, byHand('ABSENT', 'ABSENT', '25 13:00')]))).toBe('DONE ABSENT ABSENT');
      expect(short(day(GENERAL, [], [byHand('ABSENT', 'ABSENT', '25 10:00', { undoneAt: at('25 13:00') }), times]))).toBe('DONE PRESENT PRESENT');
    });

    it('for one half, without a shift, and for work outside the shift', () => {
      expect(again(day(GENERAL, [], [byHand('PRESENT', 'ABSENT'), typed('24 14:00', '24 18:00', '25 12:00')]))).toEqual(['TIMES_AFTER_RESULT', true]);
      expect(again(day('NO_SHIFT', [], [byHand('ABSENT'), times]))).toEqual(['TIMES_AFTER_RESULT', true]);
      expect(again(day(GENERAL, [], [byHand('ABSENT'), typed('24 19:00', '24 20:00', '25 12:00')]))).toEqual(['TIMES_AFTER_RESULT', true]);
    });

    it('not when the result takes no pay from work', () => {
      expect(again(day(GENERAL, [], [byHand('PRESENT'), times]))).toEqual([null, false]);
      expect(again(day(GENERAL, [], [byHand('PRESENT', 'ABSENT'), typed('24 09:00', '24 13:00', '25 12:00')]))).toEqual([null, false]);
      // It became a day off, which is never cut.
      expect(day('OFF', [], [byHand('ABSENT'), times])).toMatchObject({ first: 'OFF', waitingForHr: false });
    });
  });

  describe('the shift, day off or holiday is another one', () => {
    const basis = basisOf(workDay('24', GENERAL));
    const now = (what: What, more: Partial<WorkDay> = {}, correction: typeof all[number] = byHand('PRESENT')) =>
      again(day(what, [IN, OUT], [{ ...correction, basis }], { day: more }));

    it.each(all)('after correction %#', (correction) => {
      expect(now(GENERAL, {}, correction)).toEqual([null, false]);
      expect(now({ ...GENERAL, ends: '18:30' }, {}, correction)).toEqual(['DAY_CHANGED', true]);
    });

    it.each<[string, What, Partial<WorkDay>?]>([
      ['another start', { ...GENERAL, starts: '08:00' }],
      ['another rest', { ...GENERAL, restFrom: '12:00' }],
      ['another end of the rest', { ...GENERAL, restTo: '14:30' }],
      ['no rest', { ...GENERAL, restFrom: null, restTo: null }],
      ['another shift with the same times', { ...GENERAL, id: 'other' }],
      ['a day off', 'OFF'],
      ['a holiday', 'HOLIDAY'],
      ['no shift', 'NO_SHIFT'],
      ['the shift is now on a holiday', GENERAL, { holiday: 'Pongal' }],
    ])('%s: yes', (_, what, more = {}) => {
      expect(now(what, more)).toEqual(['DAY_CHANGED', true]);
    });

    it('changed back, only another name or other grace minutes: no', () => {
      expect(now({ ...GENERAL })).toEqual([null, false]);
      expect(now({ ...GENERAL, name: 'New name', graceMinutes: 15 })).toEqual([null, false]);
    });

    it('a day off that became a shift, a day off without a shift now, and another holiday', () => {
      expect(again(day('NO_SHIFT', [IN, OUT], [{ ...byHand('PRESENT'), basis: basisOf(workDay('24', 'OFF')) }]))).toEqual(['DAY_CHANGED', true]);
      expect(again(day(GENERAL, [IN, OUT], [{ ...byHand('PRESENT'), basis: basisOf(workDay('24', 'OFF')) }]))).toEqual(['DAY_CHANGED', true]);
      expect(again(day('HOLIDAY', [IN, OUT], [{ ...byHand('PRESENT'), basis: { ...basisOf(workDay('24', 'HOLIDAY')), holiday: 'New Year' } }]))).toEqual(['DAY_CHANGED', true]);
    });

    it('typed times are worked out with the shift as it is now', () => {
      const result = day(shift('10:00', '18:00'), [], [{ ...typed('24 09:30', '24 17:00'), basis }]);
      expect(minutes(result)).toEqual([450, 0, 60, 0]);
    });

    it.each(['OFF', 'HOLIDAY'] as const)('absent by hand, and the day becomes %s: it is not cut from pay, and HR looks', (kind) => {
      const result = day(kind, [], [{ ...byHand('PRESENT', 'ABSENT'), basis }]);
      expect(short(result)).toBe(`DONE PRESENT ${kind} waits`);
      expect(result.corrected?.result).toMatchObject({ first: 'PRESENT', second: 'ABSENT' });
      expect(short(day(kind, [], [{ ...byHand('UNPAID_LEAVE'), basis }]))).toBe(`DONE ${kind} ${kind} waits`);
      expect(short(day(kind, [], [byHand('PRESENT')]))).toBe('DONE PRESENT PRESENT');
    });

    it('absent by hand, and the day becomes a holiday on which they have a shift: it is not cut from pay either', () => {
      const result = day(GENERAL, [], [{ ...byHand('PRESENT', 'ABSENT'), basis }], { day: { holiday: 'Pongal' } });
      expect(short(result)).toBe('DONE PRESENT HOLIDAY waits');
    });
  });

  it('both at once: the check-in is named', () => {
    const basis = basisOf(workDay('24', PLAIN));
    expect(again(day(GENERAL, [checkIn('24 09:00', { receivedAt: at('25 11:00') }), OUT], [{ ...byHand('PRESENT'), basis }]))).toEqual(['NEW_CHECK_IN', true]);
  });

  it('settled by "Keep it" and by another correction, of either kind', () => {
    const basis = basisOf(workDay('24', PLAIN));
    const punches = [checkIn('24 09:00', { receivedAt: at('25 11:00') }), OUT];
    const old = { ...byHand('PRESENT'), basis };
    for (const next of [byHand('PRESENT', 'PRESENT', '25 12:00'), typed('24 09:00', null, '25 12:00')]) expect(again(day(GENERAL, punches, [old, next]))).toEqual([null, false]);
    // Undone, the older one stands there with the same question.
    expect(again(day(GENERAL, punches, [old, typed('24 09:00', null, '25 12:00', { undoneAt: at('25 13:00') })]))).toEqual(['NEW_CHECK_IN', true]);
  });

  it('never on a day without attendance: the corrections still show', () => {
    for (const [what, more] of [['NOT_WORKING', {}], [GENERAL, { attendance: false }]] as const) {
      const result = day(what, [checkIn('24 09:00', { receivedAt: at('25 11:00') })], [{ ...byHand('PRESENT'), basis: basisOf(workDay('24', PLAIN)) }, typed('24 09:00', '24 18:00')], { day: more });
      expect(short(result)).toBe('NO_ATTENDANCE');
      expect(result).toMatchObject({ checkIn: null, workedMinutes: 0, corrected: { times: expect.anything(), result: expect.anything(), lookAgain: null } });
    }
  });
});

describe('whether the end of the work is settled', () => {
  const settled = (punches: PunchFacts[], corrections: Parameters<typeof day>[2] = [], more: More = {}) => day(GENERAL, punches, corrections, { forHr: true, ...more }).endOpen;

  it('is said to HR, whatever else the day waits for', () => {
    const confirmed = confirmedAt('24 18:00', '25 08:00');
    expect(settled([IN])).toBe(true);
    expect(settled([checkIn('24 09:00', OUTSIDE)], [], { confirmed })).toBe(false);
    expect(settled([IN, checkIn('24 09:05')], [], { confirmed })).toBe(false);
    expect(settled([IN, checkOut('24 18:20', { receivedAt: at('25 09:00') })], [], { confirmed })).toBe(true);
    expect(settled([IN, checkOut('24 13:00'), OUT])).toBe(true);
    expect(settled([IN, checkOut('24 13:00'), OUT], [typed(null, '24 18:00')])).toBe(false);
    expect(settled([IN, OUT])).toBe(false);
    expect(settled([IN], [byHand('PRESENT')])).toBe(true);
  });

  it('is nothing for the app', () => {
    expect(day(GENERAL, [IN], [])).not.toHaveProperty('endOpen');
    expect(day(GENERAL, [IN], [byHand('PRESENT')])).not.toHaveProperty('endOpen');
  });
});

describe('which correction counts', () => {
  const older = typed('24 09:00', '24 17:00', '25 10:00');
  const newer = typed('24 09:00', '24 18:00', '25 11:00');
  const undone = (correction: typeof older) => ({ ...correction, undoneAt: at('25 12:00') });

  it('of each kind the newest one, in whatever order they come', () => {
    for (const corrections of [[older, newer], [newer, older]]) expect(ends(day(GENERAL, [], corrections))).toEqual(['24 09:00', '24 18:00']);
    // Two of the same moment: always the same one.
    const [a, b] = [{ ...older, id: 'a' }, { ...newer, id: 'b', at: older.at }];
    for (const corrections of [[a, b], [b, a]]) expect(day(GENERAL, [], corrections).corrected?.times?.id).toBe('b');
  });

  it('the newest takes the place of the whole older one', () => {
    expect(ends(day(GENERAL, [checkIn('24 09:25')], [older, typed(null, '24 18:00', '25 11:00')]))).toEqual(['24 09:25', '24 18:00']);
  });

  it('undo brings back the one before, and then the day as it was', () => {
    expect(ends(day(GENERAL, [], [older, undone(newer)]))).toEqual(['24 09:00', '24 17:00']);
    expect(ends(day(GENERAL, [], [undone(older), newer]))).toEqual(['24 09:00', '24 18:00']);
    expect(day(GENERAL, [IN], [undone(older), undone(newer)], { confirmed: confirmedAt('24 18:00', '25 09:00') })).toEqual(day(GENERAL, [IN], [], { confirmed: confirmedAt('24 18:00', '25 09:00') }));
    const [first, second] = [byHand('ABSENT', 'ABSENT', '25 10:00'), byHand('PRESENT', 'PRESENT', '25 11:00')];
    expect(short(day(GENERAL, [], [first, second]))).toBe('DONE PRESENT PRESENT');
    expect(short(day(GENERAL, [], [first, undone(second)]))).toBe('DONE ABSENT ABSENT');
  });

  it('typed times and a result stand side by side', () => {
    const result = day(GENERAL, [], [older, byHand('PRESENT', 'ABSENT', '25 11:00', { id: 'r', by: null })]);
    expect(short(result)).toBe('DONE PRESENT ABSENT');
    expect(minutes(result)).toEqual([420, 0, 60, 0]);
    expect(result.corrected).toEqual({
      times: { id: '25 10:00', checkIn: '2026-12-24T03:30:00.000Z', checkOut: '2026-12-24T11:30:00.000Z', reason: 'Phone was empty', by: 'HR person', at: '2026-12-25T04:30:00.000Z', request: null },
      result: { id: 'r', first: 'PRESENT', second: 'ABSENT', reason: 'Phone was empty', by: null, at: '2026-12-25T05:30:00.000Z' },
      lookAgain: null,
    });
  });

  it('one time only: the other one is null', () => {
    expect(day(GENERAL, [IN, OUT], [typed(null, '24 17:00')]).corrected).toMatchObject({ times: { checkIn: null, checkOut: '2026-12-24T11:30:00.000Z' }, result: null });
  });
});

describe('a night shift', () => {
  it('ends on the next day', () => {
    const result = day(NIGHT, [checkIn('24 22:10')], [typed('24 22:00', '25 06:30')]);
    expect(short(result)).toBe('DONE PRESENT PRESENT');
    expect(minutes(result)).toEqual([510, 0, 0, 30]);
  });

  it('on the nights the clocks change the hours are those that passed', () => {
    const night = (date: string, from: string, to: string | null) => {
      const [evening, next] = [parseDay(date), dayAfter(parseDay(date))].map(formatDay);
      const correction = typed(new Date(from), to === null ? null : new Date(to), `${next} 20:00`);
      return dayOf(evening, [workDay(evening, NIGHT), workDay(next, 'OFF')], [], `${next} 21:00`, { timeZone: 'Europe/Berlin', corrections: [correction] });
    };
    expect(minutes(night('2026-03-28', '2026-03-28T21:00:00Z', '2026-03-29T04:00:00Z'))).toEqual([420, 0, 0, 0]);
    expect(minutes(night('2026-10-24', '2026-10-24T20:00:00Z', '2026-10-25T05:00:00Z'))).toEqual([540, 0, 0, 60]);
    // Closed automatically at 06:00.
    expect(night('2026-10-24', '2026-10-24T20:00:00Z', null)).toMatchObject({ closedAt: '2026-10-25T05:00:00.000Z', workedMinutes: 540, waitingForHr: true });
  });
});

describe('for check-ins and corrections at random', () => {
  // The same numbers at every run.
  let seed = 11;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const pick = <T>(from: readonly T[]) => from[random(from.length)];
  const minute = (from: number, to: number) => new Date(at('24 00:00').getTime() + (from + random(to - from)) * 60_000);
  const HALVES: HandResult[] = ['PRESENT', 'ABSENT', 'UNPAID_LEAVE'];

  it.each(Array.from({ length: 30 }, (_, run) => run))('run %i: the order changes nothing, and the numbers fit together', () => {
    for (let index = 0; index < 20; index++) {
      const what = pick([GENERAL, PLAIN, NIGHT, 'OFF', 'HOLIDAY', 'NO_SHIFT'] as const);
      const punches = Array.from({ length: random(6) }, (_, n) => pick([checkIn, checkOut])(minute(8 * 60, 26 * 60), {
        id: `p${n}`, refused: random(6) === 0, marks: random(4) === 0 ? ['OUTSIDE'] : [], ...(random(5) === 0 && rejected('25 09:00')),
      }));
      const corrections = Array.from({ length: 1 + random(3) }, (_, n) => {
        const more = { id: `c${n}`, undoneAt: random(4) === 0 ? at('25 20:00') : null };
        const when = `25 1${random(9)}:00`;
        if (random(2)) return byHand(pick(HALVES), pick(HALVES), when, more);
        const [from, to] = [minute(8 * 60, 15 * 60), minute(16 * 60, 28 * 60)];
        return pick([typed(from, to, when, more), typed(from, null, when, more), typed(null, to, when, more)]);
      });
      const more = { now: '26 12:00', day: { way: pick(['PHONE', 'PHONE', 'HR_MARKS', 'NOT_NEEDED'] as const) } };
      const result = day(what, punches, corrections, more);
      expect(day(what, [...punches].reverse(), [...corrections].reverse(), more)).toEqual(result);

      for (const number of minutes(result)) expect(number).toBeGreaterThanOrEqual(0);
      const { times, result: hand } = result.corrected ?? {};
      if (times?.checkIn) expect(result.checkIn).toBe(times.checkIn);
      if (times?.checkOut) expect(result).toMatchObject({ checkOut: times.checkOut, closedAt: null });
      if (times?.checkIn && times.checkOut) expect(result.workedMinutes).toBeLessThanOrEqual((Date.parse(times.checkOut) - Date.parse(times.checkIn)) / 60_000);
      if (hand) expect(result.state).toBe('DONE');
      if (result.closedAt && !result.corrected?.times?.checkOut) expect(result.waitingForHr).toBe(true);
    }
  });
});
